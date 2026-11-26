"use strict";

const get = (id) => document.getElementById(id);
const state = {card: null, result: null, photo: null, probe: null, mode: "probe", chart: "profile", busy: false,
  samples: [], background: null};
const settings = [...document.querySelectorAll("[data-setting]")];
const MAX_SAMPLES = 12;

async function api(path, options) {
  const response = await fetch("/bokehclip" + path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败，请检查输入后重试。");
  return body;
}

function route(tail) {
  return "/cards/" + state.card.id + tail;
}

function savedQuery() {
  return "?revision=" + state.card.revision;
}

function notice(message, target = "notice") {
  const element = get(target);
  element.textContent = message;
  element.hidden = !message;
}

async function action(work, target = "notice") {
  if (state.busy) return;
  state.busy = true;
  document.querySelectorAll("button, select").forEach((node) => { node.disabled = true; });
  notice("", target);
  try {
    await work();
  } catch (error) {
    notice(error.message, target);
  } finally {
    state.busy = false;
    document.querySelectorAll("button, select").forEach((node) => { node.disabled = false; });
    paintBackground();
  }
}

async function library() {
  const {cards} = await api("/cards");
  const select = get("library");
  select.replaceChildren(new Option("选取已存卡片", ""));
  for (const card of cards) select.append(new Option(card.name, card.id));
  select.value = state.card?.id || "";
}

function paintSource() {
  const canvas = get("capture");
  const ctx = canvas.getContext("2d");
  const {photo,card,probe,result} = state;
  if (!photo) return;
  canvas.width = card.width;
  canvas.height = card.height;
  ctx.drawImage(photo,0,0);
  const [x0,x1,y0,y1] = result.bounds;
  const {center_x:x,center_y:y} = card.settings;
  ctx.strokeStyle = "#8ad4d2";
  ctx.lineWidth = 2;
  ctx.setLineDash([5,4]);
  ctx.strokeRect(x0,y0,x1-x0,y1-y0);
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0,y);
  ctx.lineTo(x1,y);
  ctx.stroke();
  if (result.reading) {
    ctx.strokeStyle = "#edb491";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x,y,result.reading.half_radius,0,Math.PI * 2);
    ctx.stroke();
    ctx.strokeRect(result.reading.peak_x-4,result.reading.peak_y-4,8,8);
    ctx.strokeStyle = "#b9e5db";
    ctx.strokeRect(result.reading.centroid_x-2,result.reading.centroid_y-2,4,4);
  }
  ctx.lineWidth = 1;
  for (const sample of state.samples) {
    ctx.strokeStyle = "#c7b4d8";
    ctx.strokeRect(sample.x-1,sample.y-1,3,3);
  }
  for (const patch of state.background?.patches || []) {
    ctx.strokeStyle = patch.valid ? "#8fce9d" : "#d98f8f";
    ctx.setLineDash([2,2]);
    ctx.strokeRect(patch.x-1,patch.y-1,3,3);
    ctx.setLineDash([]);
  }
  const chosen = state.background?.adopted;
  if (chosen) {
    ctx.strokeStyle = "#f0d18b";
    ctx.lineWidth = 2;
    ctx.strokeRect(chosen.x-2,chosen.y-2,5,5);
    ctx.lineWidth = 1;
  }
  const adopted = card.settings.background;
  if (adopted) {
    ctx.strokeStyle = "#edc46a";
    ctx.lineWidth = 2;
    ctx.strokeRect(adopted.x-3,adopted.y-3,7,7);
    ctx.lineWidth = 1;
  }
  if (probe) {
    ctx.strokeStyle = "#e9dfed";
    ctx.strokeRect(probe.x-6,probe.y-6,12,12);
  }
}

function paintChart() {
  const canvas = get("chart");
  const ctx = canvas.getContext("2d");
  const {width,height} = canvas;
  const {result,card} = state;
  const radial = state.chart === "coverage";
  const lo = radial ? 0 : result.bounds[0];
  const hi = radial ? result.radial.length-1 : result.bounds[1];
  const upper = radial ? 100 : 255;
  const observed = radial ? result.radial.filter((r) => r.fraction !== null).map((r) => [r.r,100*r.fraction])
    : result.profile.map((point) => [point.x,point.brightness]);
  const xAt = (x) => 48 + (width-82) * (x-lo) / Math.max(1,hi-lo);
  const yAt = (v) => height-25 - (height-45) * v / upper;
  get("chart-title").textContent = radial ? "按半径累计实际能量" : "原行亮度剖面";
  get("chart-caption").textContent = radial ? "实测背景扣除 · 原像素半径" : "原片 X · 亮度";
  ctx.fillStyle = "#f7f8fb";
  ctx.fillRect(0,0,width,height);
  ctx.font = "12px monospace";
  ctx.fillStyle = "#53576f";
  ctx.strokeStyle = "#dadfea";
  for (const level of [0,Math.round(upper/2),upper]) {
    ctx.fillText(level,8,yAt(level)+3);
    ctx.beginPath();
    ctx.moveTo(xAt(lo),yAt(level));
    ctx.lineTo(xAt(hi),yAt(level));
    ctx.stroke();
  }
  ctx.fillText(String(lo),xAt(lo),height-7);
  ctx.fillText(String(hi),xAt(hi)-14,height-7);
  ctx.strokeStyle = "#6371a7";
  ctx.lineWidth = 2;
  ctx.beginPath();
  observed.forEach(([pos,value],i) => {
    if (i) ctx.lineTo(xAt(pos),yAt(value));
    else ctx.moveTo(xAt(pos),yAt(value));
  });
  ctx.stroke();
  ctx.lineWidth = 1;
  const mark = radial ? 50 : result.background.level;
  ctx.strokeStyle = "#b07a64";
  ctx.setLineDash([5,4]);
  ctx.beginPath();
  ctx.moveTo(xAt(lo),yAt(mark));
  ctx.lineTo(xAt(hi),yAt(mark));
  ctx.stroke();
  ctx.setLineDash([]);
  if (radial && result.reading) {
    ctx.fillStyle = "#b56b44";
    ctx.fillRect(xAt(result.reading.half_radius)-3,yAt(50)-3,6,6);
  }
}

function pointLabel(point) {
  const local = point.energy === null ? "框外" : "超背景 " + point.energy.toFixed(2);
  return "(" + point.x + ", " + point.y + ") · RGB " + point.rgb.join("/") +
    " · 亮度 " + point.brightness.toFixed(4) + " · " + local;
}

function formSettings(background = state.card.settings.background) {
  const fields = Object.fromEntries(settings.map((field) => [field.dataset.setting, Number(field.value)]));
  return {...fields, background_samples: state.samples, background};
}

function backgroundRows() {
  const list = get("background-list");
  list.replaceChildren();
  if (!state.background || !state.background.patches.length) {
    const item = document.createElement("li");
    item.textContent = "还没点取暗处。";
    list.append(item);
    return;
  }
  const ranked = state.background.ranked.map((item) => item.x + "," + item.y);
  for (const patch of state.background.patches) {
    const item = document.createElement("li");
    item.className = patch.valid ? "ok" : "bad";
    if (!patch.valid) {
      item.textContent = "(" + patch.x + ", " + patch.y + ") · 不合格 · " + patch.reason;
    } else {
      const place = ranked.indexOf(patch.x + "," + patch.y) + 1;
      const median = patch.median.toFixed(4);
      const spread = patch.spread.toFixed(4);
      item.textContent = "(" + patch.x + ", " + patch.y + ") · 距灯点 " + patch.distance.toFixed(1) +
        " px · 九点中位 " + median + " · 最大差 " + spread + " · 排序 " + place + "/" + ranked.length;
    }
    list.append(item);
  }
}

function paintBackground() {
  if (!state.card) return;
  const chosen = state.background?.adopted;
  const adopted = state.card.settings.background;
  get("background-adopt").disabled = !chosen || state.busy;
  if (adopted) {
    get("background-state").textContent = "已采用实测背景 " + adopted.value.toFixed(4) +
      " · 原 (" + adopted.x + ", " + adopted.y + ")";
  } else if (chosen) {
    get("background-state").textContent = "可采用的背景 " + chosen.value.toFixed(4) +
      " · 原 (" + chosen.x + ", " + chosen.y + ")";
  } else {
    get("background-state").textContent = "未取合格暗处，按填入背景 " + state.result.background.level.toFixed(4);
  }
  get("background-level").textContent = backgroundLabel();
  backgroundRows();
}
function backgroundLabel() {
  if (!state.result) return "";
  const level = state.result.background;
  return level.measured
    ? "实测背景 " + level.level.toFixed(4) + " · 原 (" + level.x + ", " + level.y + ")"
    : "填入背景 " + level.level.toFixed(4);
}

async function refreshBackground() {
  if (!state.card) return;
  const settings = formSettings();
  state.background = await api(route("/background"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision, settings}),
  });
  paintSource();
  paintBackground();
}

function show() {
  const {card, result} = state;
  get("workspace").hidden = false;
  get("empty").hidden = true;
  get("origin").textContent = (card.synthetic ? "合成练习图" : "导入原片") + " · 修订 " + card.revision;
  get("card-title").textContent = card.name;
  get("dimensions").textContent = card.width + " × " + card.height + " px · " + card.photo_name;
  get("name").value = card.name;
  for (const field of settings) field.value = card.settings[field.dataset.setting];
  get("probe-x").max = card.width - 1;
  get("probe-y").max = card.height - 1;
  get("probe-x").value = state.probe?.x ?? card.settings.center_x;
  get("probe-y").value = state.probe?.y ?? card.settings.center_y;
  get("probe-result").textContent = state.probe ? pointLabel(state.probe) : "选择原片像素";
  const reading = result.reading;
  get("radius-value").textContent = reading ? String(reading.half_radius) : "—";
  get("radius-unit").textContent = "px";
  get("measurement-state").textContent = "原光点 (" + card.settings.center_x + ", " + card.settings.center_y + ")";
  get("selected-level").textContent = reading
    ? "峰值 " + reading.peak_luma.toFixed(4) + " · 原 (" + reading.peak_x + ", " + reading.peak_y + ")"
    : "框内没有高于 " + result.background.level.toFixed(4) + " 的点";
  get("area-level").textContent = reading
    ? "实能量 " + reading.total_energy.toFixed(4) + " · 重心 (" + reading.centroid_x.toFixed(2) +
      ", " + reading.centroid_y.toFixed(2) + ")"
    : result.samples + " 实际取样像素";
  for (const [id, filename] of Object.entries({proof: "proof.png", csv: "profile.csv", zip: "observation.zip"})) {
    get(id).href = "/bokehclip" + route("/export/" + filename) + savedQuery();
  }
  paintSource();
  paintChart();
  paintBackground();
}

async function open(card) {
  const base = "/cards/" + card.id;
  const photo = new Image();
  photo.src = "/bokehclip" + base + "/capture.png";
  const [result] = await Promise.all([api(base + "/measurement?revision=" + card.revision), photo.decode()]);
  Object.assign(state, {card, result, photo, probe: null, background: null,
    samples: card.settings.background_samples.map(({x,y}) => ({x,y}))});
  get("library").value = card.id;
  show();
  await refreshBackground();
}

async function probe(x, y) {
  state.probe = await api(route("/probe") + savedQuery() + "&x=" + x + "&y=" + y);
  get("probe-x").value = x;
  get("probe-y").value = y;
  get("probe-result").textContent = pointLabel(state.probe);
  paintSource();
}

async function pickBackground(x, y) {
  const present = state.samples.some((sample) => sample.x === x && sample.y === y);
  if (present) {
    state.samples = state.samples.filter((sample) => sample.x !== x || sample.y !== y);
    await refreshBackground();
    notice("暗处 (" + x + ", " + y + ") 已移出清单。");
    return;
  }
  state.samples = [...state.samples, {x, y}].slice(-MAX_SAMPLES);
  await refreshBackground();
  notice("暗处 (" + x + ", " + y + ") 已取，九点见下方清单。");
}

get("practice").addEventListener("click", () => action(async () => {
  await open(await api("/practice", {method: "POST"}));
  await library();
}));

get("library").addEventListener("change", () => {
  if (get("library").value) action(async () => open(await api("/cards/" + get("library").value)));
});
get("open-import").addEventListener("click", () => {
  notice("", "import-notice");
  get("import").showModal();
});
get("cancel-import").addEventListener("click", () => get("import").close());
get("upload").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const card = await api("/cards", {method: "POST", body: new FormData(event.target)});
    await open(card);
    await library();
    get("import").close();
    event.target.reset();
  }, "import-notice");
});
document.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => {
  state.mode = button.dataset.mode;
  document.querySelectorAll("[data-mode]").forEach((item) =>
    item.setAttribute("aria-pressed", String(item === button)));
}));
get("capture").addEventListener("click", (event) => {
  if (!state.card) return;
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(canvas.width - 1, Math.floor((event.clientX - rect.left) * canvas.width / rect.width)));
  const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((event.clientY - rect.top) * canvas.height / rect.height)));
  action(async () => {
    if (state.mode === "background") {
      await pickBackground(x, y);
      return;
    }
    await probe(x, y);
    if (state.mode === "center") {
      const field = (name) => settings.find((item) => item.dataset.setting === name);
      field("center_x").value = x;
      field("center_y").value = y;
      notice("已填入这个原片灯点。");
    }
  });
});
get("probe-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(() => probe(get("probe-x").value, get("probe-y").value));
});
get("background-adopt").addEventListener("click", () => action(async () => {
  const settings = formSettings();
  const card = await api(route("/background/adopt"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision, settings}),
  });
  notice("已采用实测背景 " + card.settings.background.value.toFixed(4) + "，按它重新测量。");
  await open(card);
  await library();
}));
get("background-clear").addEventListener("click", () => action(async () => {
  const card = await api(route(""), {
    method: "PATCH", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision, settings: formSettings(null)}),
  });
  notice("已改回填入背景。");
  await open(card);
  await library();
}));
get("background-reset").addEventListener("click", () => action(async () => {
  state.samples = [];
  await refreshBackground();
  notice("暗处清单已清空，保存后生效。");
}));
get("calibration").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const previous = state.card.settings.background;
    const card = await api(route(""), {
      method: "PATCH", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({revision: state.card.revision, name: get("name").value, settings: formSettings()}),
    });
    if (previous && !card.settings.background) {
      notice("新的设置下这块实测背景的九点不再合格，已改回填入背景。");
    }
    await open(card);
    await library();
  });
});
get("prepare").addEventListener("click", () => action(async () => {
  const {url} = await api(route("/prepare") + savedQuery(), {method: "POST"});
  location.assign(url);
}));
document.querySelectorAll("[data-chart]").forEach((button) => button.addEventListener("click", () => {
  state.chart = button.dataset.chart;
  document.querySelectorAll("[data-chart]").forEach((item) =>
    item.setAttribute("aria-pressed", String(item === button)));
  if (state.card) paintChart();
}));
action(library);
