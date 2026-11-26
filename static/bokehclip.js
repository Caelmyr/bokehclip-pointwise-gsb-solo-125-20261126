"use strict";

const get = (id) => document.getElementById(id);
const state = {card: null, result: null, photo: null, probe: null, mode: "probe", chart: "profile", busy: false};
const settings = [...document.querySelectorAll("[data-setting]")];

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
  if (result.bands) {
    const {y, channels} = result.bands;
    [["red", "#d86a6a"], ["blue", "#5a86d8"]].forEach(([channel, colour]) => {
      const band = channels[channel];
      if (!band) return;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      for (const x of [band.left, band.right]) {
        ctx.beginPath();
        ctx.moveTo(x - 0.5, y - 9);
        ctx.lineTo(x - 0.5, y + 9);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(band.left, y - 9);
      ctx.lineTo(band.right, y - 9);
      ctx.stroke();
    });
  }
  if (state.active) {
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(state.active.x - 3, result.bands.y - 3, 6, 6);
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
  get("chart-caption").textContent = radial ? "模型背景扣除 · 原像素半径"
    : "原片 X · 亮度 · 虚线为 R/B 半峰值";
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
  if (!radial && result.bands) {
    const {channels} = result.bands;
    [["red", "#d86a6a"], ["blue", "#5a86d8"]].forEach(([channel, colour]) => {
      const band = channels[channel];
      if (!band) return;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.setLineDash([2,2]);
      ctx.beginPath();
      ctx.moveTo(xAt(band.left),yAt(band.half));
      ctx.lineTo(xAt(band.right),yAt(band.half));
      ctx.stroke();
      ctx.setLineDash([]);
      for (const x of [band.left, band.right]) {
        ctx.beginPath();
        ctx.moveTo(xAt(x),yAt(band.half)-4);
        ctx.lineTo(xAt(x),yAt(band.half)+4);
        ctx.stroke();
      }
    });
  }
  const mark = radial ? 50 : card.settings.cutoff;
  ctx.strokeStyle = "#b07a64";
  ctx.setLineDash([5,4]);
  ctx.beginPath();
  ctx.moveTo(xAt(lo),yAt(mark));
  ctx.lineTo(xAt(hi),yAt(mark));
  ctx.stroke();
  ctx.setLineDash([]);
  if (state.active) {
    const point = result.profile.find((item) => item.x === state.active.x);
    if (point) {
      ctx.strokeStyle = "#2d3751";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xAt(point.x),yAt(point.brightness)-5);
      ctx.lineTo(xAt(point.x),yAt(point.brightness)+5);
      ctx.stroke();
    }
  }
  if (radial && result.reading) {
    ctx.fillStyle = "#b56b44";
    ctx.fillRect(xAt(result.reading.half_radius)-3,yAt(50)-3,6,6);
  }
}

function pointLabel(point) {
  const local = point.energy === null ? "框外" : "超背景 " + point.energy.toFixed(2);
  return "(" + point.x + ", " + point.y + ") · RGB " + point.rgb.join("/") +
    " · 亮度 " + point.brightness.toFixed(2) + " · " + local;
}

function channelLabel(channel) {
  return channel === "red" ? "R" : "B";
}

function paintBands() {
  const {result, probe} = state;
  if (!result?.bands) return;
  const bands = result.bands.channels;
  for (const channel of ["red", "blue"]) {
    const row = get("band-" + channel);
    const band = bands[channel];
    row.setAttribute("aria-disabled", String(!band));
    row.setAttribute("aria-pressed", String(!!band && state.active?.channel === channel));
    row.querySelectorAll(".end").forEach((end) => {
      end.textContent = band ? (end.dataset.side === "left" ? band.left : band.right) : "—";
    });
    row.querySelector("em").textContent = band ? band.width + " px" : "留空";
  }
  get("bands-caption").textContent = "原行 Y " + result.bands.y + " · 半峰区间像素宽";
  if (state.active?.channel && bands[state.active.channel] && probe && probe.x === state.active.x) {
    get("band-reading").textContent = channelLabel(state.active.channel) + " " +
      state.active.end + " 端 (" + probe.x + ", " + probe.y + ") · RGB " + probe.rgb.join("/") +
      " · 亮度 " + probe.brightness.toFixed(2);
  } else {
    get("band-reading").textContent = "在图上点任一端读取该处原 RGB。";
  }
}

function selectBand(channel, x) {
  const band = state.result?.bands?.channels[channel];
  if (!band || !state.card) return;
  const end = x === band.left ? "left" : x === band.right ? "right" : null;
  if (!end) return;
  state.active = {channel, x, end};
  paintBands();
  paintSource();
  action(() => probe(x, state.result.bands.y));
}

function show() {
  const {card, result} = state;
  if (state.active && !result.bands?.channels[state.active.channel]) state.active = null;
  get("workspace").hidden = false;
  get("empty").hidden = true;
  get("origin").textContent = (card.synthetic ? "合成练习图" : "导入原片") + " · 修订 " + card.revision;
  get("card-title").textContent = card.name;
  get("dimensions").textContent = card.width + " × " + card.height + " px · " + card.photo_name;
  get("name").value = card.name;
  for (const field of settings) field.value = card.settings[field.dataset.setting];
  get("probe-x").max = card.width - 1;
  get("probe-y").max = card.height - 1;
  settings.find((field) => field.dataset.setting === "peak_offset").max = card.width - 1;
  get("probe-x").value = state.probe?.x ?? card.settings.center_x;
  get("probe-y").value = state.probe?.y ?? card.settings.center_y;
  get("probe-result").textContent = state.probe ? pointLabel(state.probe) : "选择原片像素";
  const reading = result.reading;
  get("radius-value").textContent = reading ? String(reading.half_radius) : "—";
  get("radius-unit").textContent = "px";
  get("measurement-state").textContent = "原光点 (" + card.settings.center_x + ", " + card.settings.center_y + ")";
  get("selected-level").textContent = reading
    ? "峰值 " + reading.peak_luma.toFixed(2) + " · 原 (" + reading.peak_x + ", " + reading.peak_y + ")"
    : "框内没有高于背景的真点";
  get("area-level").textContent = reading
    ? "实能量 " + reading.total_energy.toFixed(2) + " · 重心 (" + reading.centroid_x.toFixed(2) +
      ", " + reading.centroid_y.toFixed(2) + ")"
    : result.samples + " 实际取样像素";
  for (const [id, filename] of Object.entries({proof: "proof.png", csv: "profile.csv", zip: "observation.zip"})) {
    get(id).href = "/bokehclip" + route("/export/" + filename) + savedQuery();
  }
  paintSource();
  paintChart();
  paintBands();
}

async function open(card) {
  const base = "/cards/" + card.id;
  const photo = new Image();
  photo.src = "/bokehclip" + base + "/capture.png";
  const [result] = await Promise.all([api(base + "/measurement?revision=" + card.revision), photo.decode()]);
  Object.assign(state, {card, result, photo, probe: null, active: null});
  get("library").value = card.id;
  show();
}

async function probe(x, y) {
  state.probe = await api(route("/probe") + savedQuery() + "&x=" + x + "&y=" + y);
  get("probe-x").value = x;
  get("probe-y").value = y;
  get("probe-result").textContent = pointLabel(state.probe);
  paintSource();
  paintBands();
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
    state.active = null;
    await probe(x, y);
    if (state.probe && state.probe.y === state.result.bands.y) {
      const band = ["red", "blue"].find((name) => {
        const edge = state.result.bands.channels[name];
        return edge && (state.probe.x === edge.left || state.probe.x === edge.right);
      });
      if (band) {
        state.active = {channel: band, x: state.probe.x,
          end: state.probe.x === state.result.bands.channels[band].left ? "left" : "right"};
        paintBands();
        paintSource();
        return;
      }
    }
    const field = (name) => settings.find((item) => item.dataset.setting === name);
    if (state.mode === "center") {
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
document.querySelectorAll(".band-row .end").forEach((end) => end.addEventListener("click", () => {
  const channel = end.closest(".band-row").dataset.channel;
  const band = state.result?.bands?.channels[channel];
  if (!band) return;
  selectBand(channel, end.dataset.side === "left" ? band.left : band.right);
}));
get("calibration").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const fields = Object.fromEntries(settings.map((field) => [
      field.dataset.setting, Number(field.value),
    ]));
    const card = await api(route(""), {
      method: "PATCH", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({revision: state.card.revision, name: get("name").value, settings: fields}),
    });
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
