const urls = import.meta.glob<string>("../../../node_modules/flag-icons/flags/4x3/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

export const flagUrl = (code: string) =>
  urls[`../../../node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`] ?? "";

export const Flag = ({ code }: { code: string }) => (
  <img className="flag" src={flagUrl(code)} alt="" width={28} height={21} />
);
