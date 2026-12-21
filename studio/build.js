import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(f, "utf8");
mkdirSync("dist", { recursive: true });
const script = ["model.js", "catalog.js", "workspace.js", "board.js", "ui.js"]
  .map((f) => read(f).replace(/^export /gm, ""))
  .join("\n");
writeFileSync(
  "dist/index.html",
  read("index.html")
    .replace("/*css*/", () => read("style.css"))
    .replace("/*script*/", () => script),
);
