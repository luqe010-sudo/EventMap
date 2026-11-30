import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

type AdminPaginationProps = {
  page: number;
  pageCount: number;
  pageSize: number;
  totalCount: number;
  shown: number;
  hrefFor: (page: number) => string;
};

/** Footer pager: range summary on the left, numbered pages on the right. */
export default function AdminPagination({ page, pageCount, pageSize, totalCount, shown, hrefFor }: AdminPaginationProps) {
  const first = totalCount ? (page - 1) * pageSize + 1 : 0;
  const last = totalCount ? first + shown - 1 : 0;
  return (
    <nav className="admPager" aria-label="Strony wyników">
      <span className="admPagerInfo">
        Pokazano <strong>{first}–{last}</strong> z <strong>{totalCount.toLocaleString("pl-PL")}</strong>
        <span className="admPagerSep" aria-hidden="true">·</span>
        Strona {page} z {pageCount}
      </span>
      {pageCount > 1 ? (
        <div className="admPagerPages">
          {page > 1 ? (
            <Link className="admPagerButton" href={hrefFor(page - 1)} aria-label="Poprzednia strona" scroll={false}><ChevronLeft size={16} /></Link>
          ) : <span className="admPagerButton" aria-disabled="true"><ChevronLeft size={16} /></span>}
          {pageWindow(page, pageCount).map((item, index) => item === "gap" ? (
            <span key={`gap-${index}`} className="admPagerGap" aria-hidden="true">…</span>
          ) : (
            <Link
              key={item}
              className="admPagerButton"
              data-active={item === page ? "true" : undefined}
              aria-current={item === page ? "page" : undefined}
              href={hrefFor(item)}
              scroll={false}
            >
              {item}
            </Link>
          ))}
          {page < pageCount ? (
            <Link className="admPagerButton" href={hrefFor(page + 1)} aria-label="Następna strona" scroll={false}><ChevronRight size={16} /></Link>
          ) : <span className="admPagerButton" aria-disabled="true"><ChevronRight size={16} /></span>}
        </div>
      ) : null}
    </nav>
  );
}

function pageWindow(page: number, pageCount: number): Array<number | "gap"> {
  const pages = new Set([1, pageCount, page - 1, page, page + 1]);
  if (page <= 3) [2, 3, 4].forEach((value) => pages.add(value));
  if (page >= pageCount - 2) [pageCount - 3, pageCount - 2, pageCount - 1].forEach((value) => pages.add(value));
  const sorted = [...pages].filter((value) => value >= 1 && value <= pageCount).sort((a, b) => a - b);
  const result: Array<number | "gap"> = [];
  sorted.forEach((value, index) => {
    if (index && value - sorted[index - 1] > 1) result.push("gap");
    result.push(value);
  });
  return result;
}
