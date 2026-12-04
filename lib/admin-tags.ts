"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createSupabaseUserClient } from "@/lib/supabase-user";
import { revalidatePublicEventCache } from "@/lib/public-event-cache";
import { TagFormError, validateNewTagForm, validateTagName } from "@/lib/tag-editor";
import type { Database } from "@/database.types";

export type AdminTag = Pick<Database["public"]["Tables"]["tags"]["Row"], "id" | "name" | "slug" | "created_at">;

const TAGS_PATH = "/admin/tags";

/** Every tag, for the admin tag list. Admin only. */
export async function listAdminTags(): Promise<AdminTag[]> {
  await requireAdmin(TAGS_PATH);
  const supabase = await createSupabaseUserClient();
  const { data, error } = await supabase.from("tags").select("id, name, slug, created_at").order("name", { ascending: true });
  if (error) throw new Error(`Nie udało się pobrać tagów: ${error.message}`);
  return data ?? [];
}

/** Adds a tag. The slug is unique (checked here and by tags_slug_key). Admin only. */
export async function adminCreateTagAction(formData: FormData) {
  await requireAdmin(TAGS_PATH);
  let values: { name: string; slug: string };
  try { values = validateNewTagForm(formData); }
  catch (error) { return redirectWithError(error); }

  const supabase = await createSupabaseUserClient();
  const { data: existing, error: existingError } = await supabase.from("tags").select("id").eq("slug", values.slug).maybeSingle();
  if (existingError) return redirectWithError(existingError);
  if (existing) return redirectWithError("slug-taken");

  const { data, error } = await supabase.from("tags").insert(values).select("id").maybeSingle();
  if (error) return redirectWithError(error);
  if (!data) return redirectWithError("permission");
  revalidateTagPaths();
  redirect(`${TAGS_PATH}?status=created`);
}

/** Renames a tag; the slug stays (it is in /tag/<slug> addresses). Admin only. */
export async function adminRenameTagAction(tagId: string, formData: FormData) {
  await requireAdmin(TAGS_PATH);
  let name: string;
  try { name = validateTagName(formData); }
  catch (error) { return redirectWithError(error); }

  const supabase = await createSupabaseUserClient();
  const { data, error } = await supabase.from("tags").update({ name }).eq("id", tagId).select("id").maybeSingle();
  if (error) return redirectWithError(error);
  // Zero rows: the tag is gone or RLS hid the update (no admin update policy yet).
  if (data?.id !== tagId) return redirectWithError("unconfirmed");
  revalidateTagPaths();
  redirect(`${TAGS_PATH}?status=renamed`);
}

function redirectWithError(error: unknown): never {
  redirect(`${TAGS_PATH}?error=${tagErrorCode(error)}`);
}

function tagErrorCode(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof TagFormError) return error.code;
  const code = (error as { code?: string; message?: string } | null)?.code;
  const message = (error as { message?: string } | null)?.message ?? "";
  if (code === "23505" && message.includes("tags_slug_key")) return "slug-taken";
  if (code === "42501") return "permission";
  console.error("[admin-tags] Tag write was not confirmed", error);
  return "unconfirmed";
}

function revalidateTagPaths() {
  revalidatePath(TAGS_PATH);
  revalidatePath("/admin/events", "layout");
  revalidatePath("/organizer/events", "layout");
  revalidatePublicEventCache();
}
