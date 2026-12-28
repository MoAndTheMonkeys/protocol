import { writeSheet, writeSql } from "./lib/demo.mjs";

const [cmd, arg] = process.argv.slice(2);
if (cmd === "sql") writeSql(arg, process.argv.includes("--invitations"));
else if (cmd === "sheet") writeSheet(arg);
else {
  console.error("usage: seed-demo.mjs sql <out dir> [--invitations] | sheet <out dir>");
  process.exit(2);
}
