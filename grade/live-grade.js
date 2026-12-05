  // Bitcoin Daily Market Grade: badge in the top bar + a line in the ticker (same engine and 5-minute cache as the Market grade tab)
  let lvGradeAt = 0, lvGradeMq = "";
  const GCOL = { A: "#16a34a", B: "#4ade80", C: "#94a3b8", D: "#f59e0b", F: "#ef4444" };
  async function lvGrade() {
    lvGradeAt = Date.now();
    try {
      const st = await grCompute(), r = st.res, c = grChange7(), el = $("lvGrade");
      el.style.setProperty("--gc", GCOL[r.letter]);
      el.classList.toggle("brk", !!r.brake);   // brake on: drop the label and 7-day number to make room
      el.innerHTML = `<span class="gk">${T("gradeShort")}</span><span class="gb">${r.letter}</span><span class="gs">${r.score}<small>/100</small></span>`
        + `<span class="gn">${T("g" + r.letter)}</span>`
        + (c == null ? "" : `<span class="g7">${T("g7")} <b class="${c > 0 ? "up" : c < 0 ? "dn" : ""}">${(c > 0 ? "+" : "") + c}</b></span>`)
        + (r.brake ? `<span class="gbrk">⛔ ${T("brake")}</span>` : "");
      lvGradeMq = T("mqGrade", { s: r.score, g: r.letter, l: T("g" + r.letter), u: T("u" + r.letter) })
        + (r.brake ? " — ⛔ " + T("mqBrake") : "");
    } catch (e) { /* keep the last grade; the badge stays hidden until the first one loads */ }
  }
