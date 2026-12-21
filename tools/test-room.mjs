// 測定室に記録を送るところの確認（自動のテスト）。
//   node --experimental-websocket tools/test-room.mjs
// にせもののデバイス（manual/tools/mock.js）を付けた index.html の複製を、ヘッドレスの Chrome で開き、
// 本物の API（https://logdb.699.jp）に確認用の測定室を 2 つ作って、記録を送り分ける動きを確かめる。3 分ほどかかる。
// 確認用の測定室は、終わったら（とちゅうで止まっても）消す。記録ごとの登録はサーバーに残り、4 週間で消える。
// サンドボックスの中では動かない（ヘッドレスの Chrome と通信を使う）。
// 確かめること: README の「記録ごとに測定室へ送る」。測定室まわり（index.html の st・sharePush・joinRoomForSend など）を直したら、走らせる。
// 終わりの値: 全部通れば 0、1 つでも通らなければ 1。
import { spawn } from "node:child_process";
import { rmSync, writeFileSync, readFileSync, mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const API = "https://logdb.699.jp";
// index.html の複製を作り、akadako.js を、にせもののデバイスに差しかえる
const work = mkdtempSync(join(tmpdir(), "akadako-multi-test-"));
const REAL = '<script src="https://699.jp/src/js/akadako.js"></script>';
const html = readFileSync(join(ROOT, "index.html"), "utf8");
if (!html.includes(REAL)) { console.error("akadako.js の読みこみ行が見つかりません"); process.exit(1); }
writeFileSync(join(work, "app.html"), html.replace(REAL, '<script src="mock.js"></script>'));
copyFileSync(join(ROOT, "manual/tools/mock.js"), join(work, "mock.js"));
for (const name of ["v2db.js", "qrcode.js"]) copyFileSync(join(ROOT, name), join(work, name));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = 9488, profile = `${work}/profile`;
rmSync(profile, { recursive: true, force: true });
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--window-size=1280,800", "about:blank"], { stdio: "ignore" });
let ws, id = 0; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
async function ev(expression) {
  const r = await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("page: " + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const results = []; let failed = 0;
function check(name, ok, detail = "") { results.push(`${ok ? "OK  " : "NG  "} ${name}${detail ? "  … " + detail : ""}`); if (!ok) failed++; console.log(results[results.length - 1]); }
async function api(path, token, method = "GET") {
  const res = await fetch(API + path, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let data = null; try { data = await res.json(); } catch (e) {}
  return { status: res.status, data };
}
const rooms = [];
async function devs(room) { const r = await api(`/rooms/${room.roomId}`, room.ownerToken); return r.status === 200 ? r.data.devices : null; }
const HELP = `
  window.$ = id => document.getElementById(id);
  window.wait = ms => new Promise(r => setTimeout(r, ms));
  window.fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  window.asked = []; window.confirm = text => { window.asked.push(String(text)); return true; }; window.prompt = () => null; window.alert = () => {};
  window.maps = () => JSON.parse(localStorage.getItem("akadako-multi-v2:streams") || "{}");
  window.view = () => document.body.dataset.view;
  window.startWith = async (key, code, name) => {
    document.querySelectorAll(".tile.on, .tile.selected, .tile[aria-pressed='true']").forEach(t => t.click());
    await wait(200);
    document.querySelector('.tile[data-key="' + key + '"]').click(); await wait(300);
    $("chooseGo").click(); await wait(500);
    $("startRoomSel").value = code || ""; fire($("startRoomSel"), "change"); await wait(300);
    if (code) { $("startDev").value = name; fire($("startDev"), "input"); fire($("startDev"), "change"); }
    $("startOk").click();
    for (let i = 0; i < 40 && view() !== "measure"; i++) await wait(250);
    await wait(500);
    if (!/止/.test($("recordBtn").textContent)) { $("recordBtn").click(); }
    return view() + "|" + $("recordBtn").textContent + "|" + (document.getElementById("startRoomErr").textContent || "");
  };
  window.goHomeKeep = async () => {
    $("homeBtn").click(); await wait(500);
    if ($("keepDialog").open) { $("keepOk").click(); await wait(500); }
    for (let i = 0; i < 20 && view() !== "home"; i++) await wait(250);
    return view();
  };
  window.openRec = async id => {
    document.querySelector('#homeList li[data-id="' + id + '"] .home-open').click();
    for (let i = 0; i < 40 && view() !== "measure"; i++) await wait(250);
    await wait(500); return view();
  };
`;
try {
  let target;
  for (let i = 0; i < 75 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(o => o.type === "page"); } catch (e) {} }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r));
  ws.addEventListener("message", e => { const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); }
    else if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) logs.push(m.params.type + ": " + m.params.args.map(a => a.value ?? a.description ?? "").join(" ").slice(0, 300));
    else if (m.method === "Runtime.exceptionThrown") logs.push("EXC: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 400));
  });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const load = async () => { await send("Page.navigate", { url: `file://${work}/app.html` }); await sleep(2500); await ev(HELP); };
  await load();
  check("ページが開く（トップページ）", (await ev(`return view()`)) === "home", logs.join(" / "));

  // 測定室を 2 つ作る
  for (const name of ["確認用A（消します）", "確認用B（消します）"]) {
    await ev(`$("homeRoomBtn").click(); await wait(200); $("homeRoomName").value = ${JSON.stringify(name)}; $("homeRoomGo").click(); await wait(2500);`);
  }
  rooms.push(...await ev(`return JSON.parse(localStorage.getItem("akadako-multi-v2:myrooms") || "[]")`));
  check("測定室を 2 つ作れる", rooms.length === 2 && rooms.every(r => r.code && r.ownerToken), JSON.stringify(rooms.map(r => r.name + " " + r.code)));
  const [A, B] = rooms;
  check("作っただけでは、端末は 0 台", (await devs(A)).length === 0);

  await ev(`$("connectBtn").click(); await wait(1500);`);
  // 1 つ目の記録 → A
  let r = await ev(`return await startWith("temperature", ${JSON.stringify(A.code)}, "テスト班")`);
  await sleep(13000);
  let dA = await devs(A);
  check("記録 1 を A に送る", dA.length === 1 && dA[0].rowCount > 0, `${r} 端末 ${dA.length} 行 ${dA[0]?.rowCount}`);
  const s1 = dA[0];
  const rec1 = await ev(`return Object.keys(maps())[0]`);
  await ev(`return await goHomeKeep()`);
  check("トップページに戻れる", await ev(`return view() === "home"`));
  check("トップページの測定室に「記録を送っています」と出る", await ev(`return [...document.querySelectorAll("#homeRooms .badge")].some(b => b.textContent === "記録を送っています")`));

  // 2 つ目の記録 → 同じ A
  r = await ev(`return await startWith("humidity", ${JSON.stringify(A.code)}, "テスト班")`);
  await sleep(13000);
  dA = await devs(A);
  const keep1 = dA.find(d => d.deviceId === s1.deviceId);
  check("記録 2 を同じ A に送っても、記録 1 が残る", dA.length === 2 && keep1 && keep1.rowCount >= s1.rowCount && keep1.session === s1.session, `${r} 端末 ${dA.length} 記録1の行 ${keep1?.rowCount}`);
  const s2 = dA.find(d => d.deviceId !== s1.deviceId);
  check("記録 2 は、別のタイルで、湿度", Boolean(s2) && s2.rowCount > 0 && s2.sensors[0].key === "humidity", JSON.stringify(s2 && [s2.name, s2.rowCount, s2.sensors.map(x => x.key)]));
  const rec2 = await ev(`return Object.keys(maps()).find(id => id !== ${JSON.stringify(rec1)})`);
  await ev(`return await goHomeKeep()`);

  // 3 つ目の記録 → B
  r = await ev(`return await startWith("temperature", ${JSON.stringify(B.code)}, "テスト班")`);
  await sleep(13000);
  dA = await devs(A); let dB = await devs(B);
  check("記録 3 を B に送っても、A の 2 つが残る", dA.length === 2 && dB.length === 1 && dB[0].rowCount > 0, `${r} A ${dA.length} B ${dB.length} 行 ${dB[0]?.rowCount}`);
  await ev(`return await goHomeKeep()`);

  // 4 つ目の記録 → 使わない
  r = await ev(`return await startWith("temperature", "", "")`);
  await sleep(8000);
  dA = await devs(A); dB = await devs(B);
  const n4 = await ev(`return Object.keys(maps()).length`);
  check("「使わない」の記録は、どこにも送らない", dA.length === 2 && dB.length === 1 && n4 === 3, `${r} 登録 ${n4}`);
  check("「使わない」の記録では、リモートで見る、が出る", await ev(`return !$("remoteBtn").hidden`));
  // リモートで見る
  await ev(`$("remoteBtn").click(); await wait(300); $("remoteStart").click(); await wait(6000);`);
  const remote = await ev(`const m = maps(); const e = Object.values(m).find(x => x.room && x.room.remote); return e ? e.room : null`);
  let rr = remote ? await api(`/rooms/${remote.roomId}`) : { status: 0 };
  check("リモートで見る: この記録だけの公開の測定室ができる", rr.status === 200 && rr.data.devices.length === 1, `status ${rr.status}`);
  dA = await devs(A); dB = await devs(B);
  check("リモートを始めても、A・B はそのまま", dA.length === 2 && dB.length === 1);
  await ev(`$("remoteClose").click(); await wait(200);`);
  await ev(`return await goHomeKeep()`);

  // 記録 1 を開く（見るだけ）→ 入れかわらない（セッションが同じ）。行は、前に送りきれなかった分が追いつくので、減らなければよい
  const before1 = (await devs(A)).find(d => d.deviceId === s1.deviceId);
  await ev(`return await openRec(${JSON.stringify(rec1)})`);
  await sleep(9000);
  dA = await devs(A);
  let now1 = dA.find(d => d.deviceId === s1.deviceId), now2 = dA.find(d => d.deviceId === s2.deviceId);
  check("記録 1 を開き直しても、同じタイルのまま（入れかわらない）", dA.length === 2 && now1.session === s1.session && now1.rowCount >= before1.rowCount && now2.rowCount > 0 && now2.session === s2.session, `行 ${before1.rowCount}→${now1.rowCount}`);
  check("開き直した記録 1 は、A に送っている表示", await ev(`return $("shareBtn").classList.contains("on")`));
  // 続きを記録 → 同じタイルに足される
  await ev(`$("recordBtn").click(); await wait(200);`);
  await sleep(12000);
  dA = await devs(A); now1 = dA.find(d => d.deviceId === s1.deviceId);
  check("記録 1 の続きは、同じタイルに足される", dA.length === 2 && now1.session === s1.session && now1.rowCount > before1.rowCount, `行 ${before1.rowCount}→${now1.rowCount}`);
  await ev(`$("recordBtn").click(); await wait(300);`);

  // 測定室から外す → また送る
  await ev(`$("shareBtn").click(); await wait(300);`);
  check("「この記録を測定室から外す」が出る（作った端末でも）", await ev(`return !$("roomLeave").hidden && $("roomLeave").textContent`) === "この記録を測定室から外す");
  await ev(`$("roomLeave").click(); await wait(2500);`);
  dA = await devs(A);
  check("外すと、A からその記録だけ消える", dA.length === 1 && dA[0].deviceId === s2.deviceId);
  await ev(`$("roomPickSel").value = ${JSON.stringify(A.code)}; fire($("roomPickSel"), "change"); await wait(300); $("roomPickDev").value = "テスト班"; fire($("roomPickDev"), "input"); $("roomPickGo").click(); await wait(8000);`);
  dA = await devs(A); now1 = dA.find(d => d.deviceId === s1.deviceId);
  check("また送ると、同じ記録が A に戻る", dA.length === 2 && Boolean(now1) && now1.rowCount > 0, `行 ${now1?.rowCount}`);
  await ev(`$("roomDialogClose").click(); await wait(200);`);
  await ev(`return await goHomeKeep()`);

  // 一覧で記録 2 を消す → A から外れる → 元に戻す → 戻る
  await ev(`window.asked = []; document.querySelector('#homeList li[data-id="${rec2}"] input').click(); await wait(200); $("homeDelete").click(); await wait(3500);`);
  const asked = await ev(`return window.asked.join(" / ")`);
  check("測定室に送っている記録を消すときは、「測定室からも消えます」と確かめる", /測定室「確認用A（消します）」に送っている記録です。消すと、測定室からも消えます/.test(asked), asked);
  dA = await devs(A);
  check("記録 2 を消すと、A からも外れる", dA.length === 1 && dA[0].deviceId === s1.deviceId, `端末 ${dA.length}`);
  await ev(`$("homeUndoBtn").click(); await wait(3500);`);
  dA = await devs(A); now2 = dA.find(d => d.deviceId === s2.deviceId);
  check("「元に戻す」で、A にも戻る（行もそのまま）", dA.length === 2 && Boolean(now2) && now2.rowCount > 0, `行 ${now2?.rowCount}`);

  // 消す → 元に戻す → すぐ開く（測定室に入り直す通信が終わる前でも、登録を見失わない）
  await ev(`document.querySelector('#homeList li[data-id="${rec2}"] input').click(); await wait(200); $("homeDelete").click(); await wait(3500); $("homeUndoBtn").click(); for (let i = 0; i < 100 && !document.querySelector('#homeList li[data-id="${rec2}"]'); i++) await wait(20);`);
  await ev(`return await openRec(${JSON.stringify(rec2)})`);
  await sleep(7000);
  dA = await devs(A); now2 = dA.find(d => d.deviceId === s2.deviceId);
  check("元に戻してすぐ開いても、同じタイルで A に送る状態", dA.length === 2 && Boolean(now2) && now2.session === s2.session && await ev(`return $("shareBtn").classList.contains("on") && !maps()[${JSON.stringify(rec2)}].gone`), `端末 ${dA.length}`);
  await ev(`return await goHomeKeep()`);
  // リモートの記録を消す → その測定室は無くなる
  const remId = await ev(`const m = maps(); return Object.keys(m).find(id => m[id].room && m[id].room.remote)`);
  await ev(`window.asked = []; document.querySelector('#homeList li[data-id="${remId}"] input').click(); await wait(200); $("homeDelete").click(); await wait(3500);`);
  check("リモートで見ている記録を消すときも、確かめる", /リモートで見る/.test(await ev(`return window.asked.join(" / ")`)));
  rr = await api(`/rooms/${remote.roomId}`);
  check("リモートで見ていた記録を消すと、見られなくなる", rr.status === 404, `status ${rr.status}`);

  // 読みこみ直し
  await load();
  await ev(`return await openRec(${JSON.stringify(rec1)})`);
  check("読みこみ直しても、記録 1 は A に送る状態", await ev(`return $("shareBtn").classList.contains("on")`));
  await ev(`return await goHomeKeep()`);

  // 前の作りからの引きつぎ
  await ev(`const m = maps(); localStorage.setItem("akadako-multi-v2:stream", JSON.stringify(m[${JSON.stringify(rec1)}])); localStorage.removeItem("akadako-multi-v2:streams"); localStorage.removeItem("akadako-multi-v2:devname");`);
  await load();
  const mig = await ev(`return { keys: Object.keys(maps()), name: localStorage.getItem("akadako-multi-v2:devname") }`);
  check("前の作りの登録を、さいごに送っていた記録に引きつぐ", mig.keys.length === 1 && mig.keys[0] === rec1 && mig.name === "テスト班", JSON.stringify(mig));
  await ev(`return await openRec(${JSON.stringify(rec1)})`);
  await sleep(7000);
  dA = await devs(A); now1 = dA.find(d => d.deviceId === s1.deviceId);
  check("引きついだあとも、同じタイルに送る", Boolean(now1) && now1.session === s1.session && await ev(`return $("shareBtn").classList.contains("on")`), `session ${now1?.session === s1.session}`);
} catch (error) {
  failed++; console.log("止まりました:", error.message);
} finally {
  for (const room of rooms) { const r = await api(`/rooms/${room.roomId}`, room.ownerToken, "DELETE"); console.log("片づけ:", room.name, r.status); }
  chrome.kill();
  await sleep(500);
  rmSync(work, { recursive: true, force: true });
}
console.log("---- コンソール ----"); console.log([...new Set(logs)].slice(0, 30).join("\n") || "（エラー・警告なし）");
console.log(failed ? `NG ${failed}` : "全部 OK");
process.exit(failed ? 1 : 0);
