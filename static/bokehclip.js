"use strict";

const get = (id) => document.getElementById(id);
const state = {card: null, result: null, photo: null, probe: null, mode: "probe", chart: "profile", busy: false,
  order: null, orders: []};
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
  const aperture = card.aperture;
  if (aperture?.adopted) {
    ctx.strokeStyle = "#9dbb72";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x,y,aperture.inner_radius,0,Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#d9c470";
    ctx.setLineDash([6,4]);
    ctx.beginPath();
    ctx.arc(x,y,aperture.outer_radius,0,Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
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

function meter(value) {
  return value === null || value === undefined ? "—" : (100 * value).toFixed(1) + "%";
}

function paintAperture() {
  const card = state.card;
  const list = get("aperture-pieces");
  const aperture = card.aperture;
  list.replaceChildren();
  if (aperture) {
    for (const piece of aperture.candidates) {
      const row = document.createElement("li");
      row.className = piece.qualified ? "qualified" : "short";
      const adopted = piece.piece === aperture.adopted;
      const mark = adopted ? "采用" : piece.qualified ? "备用" : "不亮";
      row.textContent = piece.piece + " 挡心 " + piece.inner_radius + " / 外口 " + piece.outer_radius +
        " · 实能量 " + piece.transmitted_energy.toFixed(2) + " · " + meter(piece.ratio) + " · " + mark;
      if (piece.piece === aperture.adopted) row.setAttribute("aria-current", "true");
      list.append(row);
    }
    get("aperture-summary").textContent = aperture.adopted
      ? "采用 " + aperture.adopted + "：挡心 " + aperture.inner_radius + " px、外口 " + aperture.outer_radius +
        " px，预计透过实能量 " + aperture.transmitted_energy.toFixed(2) + "（" + meter(aperture.ratio) +
        "）。原实能量 " + aperture.total_energy.toFixed(2) + "，背景 " + aperture.background + "。"
      : "两副都不够亮：原实能量的40%要求未达到，不开单（A " + meter(aperture.candidates[0]?.ratio) +
        "、B " + meter(aperture.candidates[1]?.ratio) + "）。";
  }
  const order = state.order;
  const matching = Boolean(aperture?.adopted && order &&
    order.piece === aperture.adopted && order.inner_radius === aperture.inner_radius &&
    order.outer_radius === aperture.outer_radius && order.signed_energy === aperture.transmitted_energy);
  get("aperture-open").disabled = Boolean(aperture?.adopted && matching);
  get("aperture-open").textContent = matching ? "已开光阑单" :
    (aperture?.adopted ? "开光阑单（按当前灯点）" : "开光阑单");
  paintOrder();
}

function paintOrder() {
  const order = state.order;
  get("order-state").textContent = order
    ? ((order.state === "installed" ? "已装首件" : order.confirmation.label) + " · " + order.piece + " 挡心 " +
       order.inner_radius + " / 外口 " + order.outer_radius + " px · 修订 " + order.revision)
    : "没有工单";
  const note = order ? order.confirmation.note : "";
  get("confirm-result").textContent = order && order.confirmation.checked_at
    ? (order.confirmation.label + "：签值 " + order.confirmation.signed_energy.toFixed(2) +
       "，实读 " + (order.confirmation.actual_energy === null ? "—" : order.confirmation.actual_energy.toFixed(2)) +
       (order.confirmation.difference === null ? "" : "，相差 " + order.confirmation.difference.toFixed(2) +
        "（允许 " + order.confirmation.tolerance.toFixed(2) + "）") +
       (note ? " · " + note : ""))
    : note;
  get("confirm-first").disabled = !order;
  get("order-return").value = order?.confirmation?.return_card || "";
}

async function loadOrder() {
  const [listing, {cards}] = await Promise.all([api("/orders"), api("/cards")]);
  state.orders = listing.orders;
  state.order = null;
  const match = state.orders.find((row) => row.card === state.card?.id);
  if (match) state.order = await api("/orders/" + match.id);
  const select = get("order-return");
  select.replaceChildren(new Option("没有本次回件", ""));
  for (const row of cards) {
    if (row.id !== state.card?.id) select.append(new Option(row.name, row.id));
  }
}

function pointLabel(point) {
  const local = point.energy === null ? "框外" : "超背景 " + point.energy.toFixed(2);
  return "(" + point.x + ", " + point.y + ") · RGB " + point.rgb.join("/") +
    " · 亮度 " + point.brightness.toFixed(2) + " · " + local;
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
    ? "峰值 " + reading.peak_luma.toFixed(2) + " · 原 (" + reading.peak_x + ", " + reading.peak_y + ")"
    : "框内没有高于背景的真点";
  get("area-level").textContent = reading
    ? "实能量 " + reading.total_energy.toFixed(2) + " · 重心 (" + reading.centroid_x.toFixed(2) +
      ", " + reading.centroid_y.toFixed(2) + ")"
    : result.samples + " 实际取样像素";
  for (const [id, filename] of Object.entries({proof: "proof.png", csv: "profile.csv", zip: "observation.zip"})) {
    get(id).href = "/bokehclip" + route("/export/" + filename) + savedQuery();
  }
  paintAperture();
  paintSource();
  paintChart();
}

async function open(card) {
  const base = "/cards/" + card.id;
  const photo = new Image();
  photo.src = "/bokehclip" + base + "/capture.png";
  const [result] = await Promise.all([api(base + "/measurement?revision=" + card.revision), photo.decode()]);
  Object.assign(state, {card, result, photo, probe: null});
  get("library").value = card.id;
  await loadOrder();
  show();
}

async function probe(x, y) {
  state.probe = await api(route("/probe") + savedQuery() + "&x=" + x + "&y=" + y);
  get("probe-x").value = x;
  get("probe-y").value = y;
  get("probe-result").textContent = pointLabel(state.probe);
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
get("aperture-open").addEventListener("click", () => action(async () => {
  const card = await api(route("/aperture"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.card.revision}),
  });
  if (!card.aperture.adopted) {
    await open(card);
    await library();
    notice("两副光阑都不够亮，未开单：A " + meter(card.aperture.candidates[0].ratio) +
           "、B " + meter(card.aperture.candidates[1].ratio) + "。");
    return;
  }
  const order = await api("/cards/" + card.id + "/orders?revision=" + card.revision, {method: "POST"});
  await open(card);
  await library();
  notice("已装 " + order.piece + " 首件，签值实能量 " + order.signed_energy.toFixed(2) +
         "（挡心 " + order.inner_radius + " px、外口 " + order.outer_radius + " px）。");
}));
get("order-return").addEventListener("change", () => {
  if (!state.order) return;
  if (get("order-return").value !== (state.order.confirmation.return_card || "")) {
    get("confirm-result").textContent = "已改选回件，请重新点「确认首件」，结论才会记回工单。";
  } else {
    paintOrder();
  }
});
get("confirm-first").addEventListener("click", () => action(async () => {
  const order = await api("/orders/" + state.order.id, {
    method: "PATCH", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({revision: state.order.revision, return_card: get("order-return").value}),
  });
  state.order = order;
  await loadOrder();
  notice("首件结论：" + order.confirmation.label + "。");
}));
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
