// A small Markdown renderer for the guide pages: headings, bold, italic, numbered and bulleted lists, links and
// paragraphs. Everything is escaped first, so guide text can never inject markup.

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function inline(text) {
  let out = escapeHtml(text);
  const links = [];
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safe = /^https?:\/\//i.test(url) ? url : null;
    const html = safe ? `<a href="${safe}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
    links.push(html);
    return `\u0000${links.length - 1}\u0000`;
  });
  out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, "$1<em>$2</em>");
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => links[Number(i)]);
  return out;
}

export function renderMarkdown(source) {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  let list = null; // "ol" or "ul"
  let para = [];

  const flushPara = () => {
    if (para.length) html.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (list) html.push(`</${list}>`);
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const ordered = /^\s*(\d+)\.\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      closeList();
    } else if (heading) {
      flushPara();
      closeList();
      const level = Math.min(6, heading[1].length + 1);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (ordered) {
      flushPara();
      if (list !== "ol") {
        closeList();
        list = "ol";
        html.push(ordered[1] === "1" ? "<ol>" : `<ol start="${Number(ordered[1])}">`);
      }
      html.push(`<li>${inline(ordered[2])}</li>`);
    } else if (bullet) {
      flushPara();
      if (list !== "ul") {
        closeList();
        list = "ul";
        html.push("<ul>");
      }
      html.push(`<li>${inline(bullet[1])}</li>`);
    } else {
      closeList();
      para.push(line.trim());
      flushPara(); // the guide writes one thought per line, so each line is its own paragraph
    }
  }
  flushPara();
  closeList();
  return html.join("\n");
}
