import { SearchIcon } from "./icons";

const recentItems = [
  { label: "Staff Product Designer — Linear", type: "Application" },
  { label: "Sarah Chen — Vercel Recruiting", type: "Recruiter" },
  { label: "Base_Resume_2026.pdf", type: "Document" },
];

export default function SearchDialog() {
  return (
    <dialog
      id="search-dialog"
      aria-label="Global search"
      className="w-full max-w-xl rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-0 shadow-xl backdrop:bg-light-scrim/35"
    >
      <div className="flex items-center gap-sm px-lg py-md border-b border-light-outline-variant dark:border-dark-outline-variant">
        <SearchIcon className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
        <input
          id="command-search-input"
          type="search"
          placeholder="Search applications, recruiters, documents, or jump to view…"
          className="w-full border-0 bg-transparent font-body text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:ring-0 focus:outline-none p-0"
        />
        <button
          id="close-search-btn"
          type="button"
          className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant px-xs py-xs rounded-sm"
        >
          ESC
        </button>
      </div>
      <div className="p-sm">
        <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant px-sm py-xs">
          Recent
        </p>
        <ul className="flex flex-col">
          {recentItems.map((item) => (
            <li
              key={item.label}
              className="px-sm py-sm rounded hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container flex items-center justify-between cursor-pointer"
            >
              <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                {item.label}
              </span>
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {item.type}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
