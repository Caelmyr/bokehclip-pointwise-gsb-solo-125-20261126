"use strict";

const get = (id) => document.getElementById(id);
const state = {card: null, result: null, photo: null, probe: null, mode: "probe", chart: "profile", busy: false, distanceLookup: null};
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
  if (result.axis?.candidates) {
    for (const candidate of result.axis.candidates) {
      const adopted = candidate.axis_x === result.axis.selected_axis_x;
      ctx.strokeStyle = adopted ? "#f0b68b" : "rgba(138,212,210,.42)";
      ctx.lineWidth = adopted ? 2 : 1;
      ctx.setLineDash(adopted ? [7,4] : [3,5]);
      ctx.beginPath();
      ctx.moveTo(candidate.axis_x + .5,y0);
      ctx.lineTo(candidate.axis_x + .5,y1);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0,y);
  ctx.lineTo(x1,y);
  ctx.stroke();
  if (probe?.has_counterpart && probe.counterpart) {
    const cp = probe.counterpart;
    ctx.strokeStyle = "#b9e5db";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(probe.x,probe.y);
    ctx.lineTo(cp.x,cp.y);
    ctx.stroke();
    ctx.strokeRect(cp.x-6,cp.y-6,12,12);
  }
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
  if (probe) {
    ctx.strokeStyle = "#e9dfed";
    ctx.strokeRect(probe.x-6,probe.y-6,12,12);
  }
}

function paintAxisChart() {
  const canvas = get("chart");
  const ctx = canvas.getContext("2d");
  const {width,height} = canvas;
  const axis = state.result.axis;
  const rows = axis?.distances || [];
  get("chart-title").textContent = "竖轴左右累计超背景能量";
  get("chart-caption").textContent = "离采用竖轴的原距离 · 左/右实像素累加";
  ctx.fillStyle = "#f7f8fb";
  ctx.fillRect(0,0,width,height);
  if (!axis?.selected_axis_x || !rows.length) {
    ctx.fillStyle = "#53576f";
    ctx.font = "14px sans-serif";
    ctx.fillText("没有达到最少实对数的备选竖轴",70,82);
    return;
  }
  const lo = 0;
  const hi = rows[rows.length - 1].distance || 1;
  const upper = Math.max(1,...rows.map((row) => Math.max(row.left_cumulative,row.right_cumulative)));
  const xAt = (d) => 48 + (width-82) * d / Math.max(1,hi-lo);
  const yAt = (v) => height-25 - (height-45) * v / upper;
  ctx.font = "12px monospace";
  ctx.strokeStyle = "#dadfea";
  ctx.fillStyle = "#53576f";
  for (const level of [0,upper/2,upper]) {
    ctx.fillText(level >= 1000 ? level.toExponential(1) : level.toFixed(level < 10 ? 1 : 0),8,yAt(level)+3);
    ctx.beginPath(); ctx.moveTo(xAt(lo),yAt(level)); ctx.lineTo(xAt(hi),yAt(level)); ctx.stroke();
  }
  ctx.fillText("d=0",xAt(lo),height-7);
  ctx.fillText(String(hi),xAt(hi)-18,height-7);
  const drawLine = (key,color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    rows.forEach((row,i) => {
      const x = xAt(row.distance), y = yAt(row[key]);
      if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
    });
    ctx.stroke();
  };
  drawLine("left_cumulative","#3f8e9b");
  drawLine("right_cumulative","#b56b44");
  ctx.font = "12px sans-serif";
  ctx.fillStyle = "#3f8e9b"; ctx.fillText("左",width-118,18);
  ctx.fillStyle = "#b56b44"; ctx.fillText("右",width-82,18);
  ctx.fillStyle = "#53576f"; ctx.fillText("点击图可按距离查询",width-170,18);
  const d = Number(state.distanceLookup?.distance);
  const row = Number.isFinite(d) && rows.find((item) => item.distance === d);
  if (row) {
    ctx.strokeStyle = "#b07a64"; ctx.setLineDash([5,4]); ctx.lineWidth=1;
    ctx.beginPath(); ctx.moveTo(xAt(d),yAt(0)); ctx.lineTo(xAt(d),yAt(upper)); ctx.stroke();
    ctx.setLineDash([]);
    for (const [key,color] of [["left_cumulative","#3f8e9b"],["right_cumulative","#b56b44"]]) {
      ctx.fillStyle=color; ctx.fillRect(xAt(d)-3,yAt(row[key])-3,6,6);
    }
  }
}

function paintChart() {
  if (state.chart === "axis") return paintAxisChart();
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
  get("chart-caption").textContent = radial ? "模型背景扣除 · 原像素半径" : "原片 X · 亮度";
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
  const mark = radial ? 50 : card.settings.cutoff;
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
  let text = "(" + point.x + ", " + point.y + ") · RGB " + point.rgb.join("/") +
    " · 亮度 " + point.brightness.toFixed(2) + " · " + local;
  if (point.has_counterpart && point.counterpart) {
    const cp = point.counterpart;
    text += " · 有本次采用的真实对应点 (" + cp.x + ", " + cp.y + ") RGB " + cp.rgb.join("/");
  } else if (point.axis_x !== undefined) {
    const reasons = {
      no_adopted_axis: "无已采用竖轴",
      outside_box: "不在取样框内",
      axis_pixel_excluded: "轴上像素先不计",
      not_real_pair: "没有合格真实对应点",
    };
    text += " · 无本次采用真实对应点（" + (reasons[point.reason] || "未配成实对") + "）";
  }
  return text;
}

function formatBias(bias) {
  if (bias === null || bias === undefined || Number.isNaN(bias)) return "—";
  return (bias >= 0 ? "+" : "") + (100 * bias).toFixed(2) + "%";
}

function renderAxis() {
  const axis = state.result.axis;
  const adopted = axis?.selected_axis_x;
  get("axis-adopted").textContent = adopted === null || adopted === undefined
    ? "无候选达到 " + (axis?.min_pairs ?? state.card.settings.min_pairs ?? "") + " 对"
    : "采用竖轴 X=" + adopted + " · " + axis.pair_count + " 个实对";
  const biasNode = get("axis-bias");
  biasNode.textContent = formatBias(axis?.bias);
  biasNode.dataset.bias = axis?.bias === null || axis?.bias === undefined ? "" : String(axis.bias);
  biasNode.dataset.value = biasNode.dataset.bias;
  get("axis-readout").dataset.leftEnergy = axis?.left_energy ?? "";
  get("axis-readout").dataset.rightEnergy = axis?.right_energy ?? "";
  get("axis-readout").dataset.axisX = adopted ?? "";
  const direction = axis?.direction;
  get("axis-direction").textContent =
    direction === "right" ? "右侧拖光/余辉更多（正）" :
    direction === "left" ? "左侧拖光/余辉更多（负）" :
    direction === "balanced" ? "左右完全相等" : "暂无可累计实对";
  if (axis?.bias !== null && axis?.bias !== undefined) {
    get("axis-energy").textContent = "左超背景 " + axis.left_energy.toFixed(2) +
      " · 右超背景 " + axis.right_energy.toFixed(2) +
      " · 偏向值 " + axis.bias.toFixed(4) + " =（右−左）/（右+左）";
  } else {
    get("axis-energy").textContent = "右 − 左 / 右 + 左；负差按 0 计入两边超背景能量。";
  }
  const holder = get("axis-candidates");
  holder.replaceChildren();
  for (const candidate of axis?.candidates || []) {
    const row = document.createElement("div");
    row.className = "axis-candidate" +
      (candidate.axis_x === adopted ? " adopted" : "") +
      (candidate.eligible ? "" : " ineligible");
    row.dataset.axisX = candidate.axis_x;
    row.textContent = "X=" + candidate.axis_x + " · 距光点 " +
      candidate.distance_to_center + "px · 实对 " + candidate.pair_count +
      " · 偏向 " + formatBias(candidate.bias) +
      (candidate.eligible ? "" : " · 未达下限") +
      (candidate.axis_x === adopted ? " · 本次采用" : "");
    holder.append(row);
  }
  const input = get("distance-input");
  const maxDistance = axis?.distances?.length ? axis.distances[axis.distances.length - 1].distance : 1;
  input.max = maxDistance;
  if (!state.distanceLookup) input.placeholder = "1–" + maxDistance;
}

function renderDistance(data) {
  state.distanceLookup = data;
  get("distance-input").value = data.distance;
  const totalLeft = data.pairs.reduce((sum,pair) => sum + pair.left_energy,0);
  const totalRight = data.pairs.reduce((sum,pair) => sum + pair.right_energy,0);
  get("distance-summary").textContent = "d=" + data.distance + " 原距离 · " +
    data.count + " 个真实同 Y 对 · 左能 " + totalLeft.toFixed(2) +
    " · 右能 " + totalRight.toFixed(2);
  get("distance-summary").dataset.distance = data.distance;
  get("distance-summary").dataset.count = data.count;
  get("distance-summary").dataset.leftEnergy = totalLeft;
  get("distance-summary").dataset.rightEnergy = totalRight;
  const box = get("distance-table");
  box.hidden = false;
  box.replaceChildren();
  if (!data.pairs.length) {
    box.textContent = "这个距离没有符合框内、通道非 0/255 且至少一边亮过背景的实对。";
    return;
  }
  const table = document.createElement("table");
  table.innerHTML = "<thead><tr><th>原 Y</th><th>左 X</th><th>左 RGB / 亮度</th><th>右 X</th><th>右 RGB / 亮度</th></tr></thead>";
  const tbody = document.createElement("tbody");
  for (const pair of data.pairs) {
    const tr = document.createElement("tr");
    tr.dataset.y = pair.y;
    tr.innerHTML = "<td>" + pair.y + "</td>" +
      "<td>" + pair.left.x + "</td><td>" + pair.left.rgb.join("/") + " · " + pair.left.brightness.toFixed(2) + "</td>" +
      "<td>" + pair.right.x + "</td><td>" + pair.right.rgb.join("/") + " · " + pair.right.brightness.toFixed(2) + "</td>";
    tbody.append(tr);
  }
  table.append(tbody);
  box.append(table);
}

async function lookupDistance(distance) {
  const data = await api(route("/axis-lookup") + savedQuery() + "&distance=" + encodeURIComponent(distance));
  renderDistance(data);
  paintChart();
}

function show() {
  const {card, result} = state;
  get("workspace").hidden = false;
  get("empty").hidden = true;
  get("origin").textContent = (card.synthetic ? "合成练习图" : "导入原片") + " · 修订 " + card.revision;
  get("card-title").textContent = card.name;
  get("dimensions").textContent = card.width + " × " + card.height + " px · " + card.photo_name;
  get("name").value = card.name;
  for (const field of settings) {
    const value = card.settings[field.dataset.setting];
    if (Array.isArray(value)) field.value = value.join(", ");
    else if (value === undefined || value === null) {
      field.value = field.dataset.setting === "min_pairs" ? "20" : "";
    } else field.value = value;
  }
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
    ? "峰值 " + reading.peak_luma.toFixed(2) + " · 原 (" + reading.peak_x + ", " + reading.peak_y + ")"
    : "框内没有高于背景的真点";
  get("area-level").textContent = reading
    ? "实能量 " + reading.total_energy.toFixed(2) + " · 重心 (" + reading.centroid_x.toFixed(2) +
      ", " + reading.centroid_y.toFixed(2) + ")"
    : result.samples + " 实际取样像素";
  for (const [id, filename] of Object.entries({proof: "proof.png", csv: "profile.csv", "axis-csv": "axis-pairs.csv", zip: "observation.zip"})) {
    get(id).href = "/bokehclip" + route("/export/" + filename) + savedQuery();
  }
  renderAxis();
  if (state.distanceLookup) renderDistance(state.distanceLookup);
  else {
    get("distance-input").value = "";
    get("distance-table").hidden = true;
    get("distance-table").replaceChildren();
    get("distance-summary").textContent = result.axis?.selected_axis_x
      ? "输入离轴原距离或点击“左右拖光”图，查同一原 Y 的两边实像素。"
      : "采用竖轴后，可按离轴原距离查两边实值。";
  }
  paintSource();
  paintChart();
}

async function open(card) {
  const base = "/cards/" + card.id;
  const photo = new Image();
  photo.src = "/bokehclip" + base + "/capture.png";
  const [result] = await Promise.all([api(base + "/measurement?revision=" + card.revision), photo.decode()]);
  Object.assign(state, {card, result, photo, probe: null, distanceLookup: null});
  get("library").value = card.id;
  show();
}

async function probe(x, y) {
  state.probe = await api(route("/probe") + savedQuery() + "&x=" + x + "&y=" + y);
  get("probe-x").value = x;
  get("probe-y").value = y;
  get("probe-result").textContent = pointLabel(state.probe);
  get("probe-result").dataset.paired = String(Boolean(state.probe.has_counterpart));
  if (state.probe.counterpart) {
    get("probe-result").dataset.counterpartX = state.probe.counterpart.x;
    get("probe-result").dataset.counterpartY = state.probe.counterpart.y;
  } else {
    delete get("probe-result").dataset.counterpartX;
    delete get("probe-result").dataset.counterpartY;
  }
  paintSource();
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
    await probe(x, y);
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
get("distance-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const distance = get("distance-input").value;
  action(() => lookupDistance(distance));
});
get("chart").addEventListener("click", (event) => {
  if (state.chart !== "axis" || !state.result?.axis?.selected_axis_x) return;
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const px = (event.clientX - rect.left) * canvas.width / rect.width;
  const rows = state.result.axis.distances || [];
  const hi = rows.length ? rows[rows.length - 1].distance : 1;
  const x = Math.round((px - 48) * Math.max(1, hi) / Math.max(1, canvas.width - 82));
  if (x >= 1 && x <= hi) action(() => lookupDistance(x));
});
get("calibration").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const fields = Object.fromEntries(settings.map((field) => [
      field.dataset.setting,
      field.dataset.setting === "axis_xs" ? field.value : Number(field.value),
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
