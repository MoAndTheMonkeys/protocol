function proofs() {
  let passed = 0;
  let failed = 0;
  const notes = [];
  const check = (ok, what, detail = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
    if (ok) passed++;
    else failed++;
    return Boolean(ok);
  };
  const note = (text) => notes.push(text);
  const end = () => {
    for (const text of notes) console.log(`NOTE  ${text}`);
    console.log(`\n${passed} of ${passed + failed} passed`);
    process.exit(failed || !passed ? 1 : 0);
  };
  return {
    check,
    note,
    end,
    get failed() {
      return failed;
    },
    get passed() {
      return passed;
    },
  };
}

module.exports = { proofs };
