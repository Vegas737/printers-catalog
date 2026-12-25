let selectedPrinterId = null;
let selectedLookupId = null;

const getLookupKey = () => document.querySelector('input[name="lookup"]:checked').value;

document.querySelectorAll(".tabs button").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    if (btn.dataset.tab === "input") await reloadCombos();
    if (btn.dataset.tab === "all") await refreshAll();
    if (btn.dataset.tab === "search") await runSearch();
    if (btn.dataset.tab === "lookup") await refreshLookup();
  });
});

function renderPrintersTable(tableEl, rows, onSelect) {
  tableEl.innerHTML = `
    <thead><tr>
      <th>ID</th><th>Модель</th><th>Бренд</th><th>Тип</th>
      <th>Состояние</th><th>Размещение</th><th>Цена</th><th>Год</th>
    </tr></thead><tbody></tbody>`;
  const tbody = tableEl.querySelector("tbody");
  for (const r of rows) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${r.id}</td><td>${r.model}</td><td>${r.brand}</td><td>${r.type}</td>
      <td>${r.status}</td><td>${r.location}</td><td>${r.price}</td><td>${r.year}</td>`;
    tr.onclick = () => {
      tableEl.querySelectorAll("tr").forEach((x) => x.classList.remove("selected"));
      tr.classList.add("selected");
      onSelect?.(r.id);
    };
    tbody.appendChild(tr);
  }
}

async function fillSelect(id, key) {
  const res = await fetch(`https://printers-catalog.onrender.com/api/lookups/${key}`);
  const items = await res.json();
  const sel = document.getElementById(id);
  const prev = sel.value;
  sel.innerHTML = items.map((i) => `<option value="${i.name}">${i.name}</option>`).join("");
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

async function reloadCombos() {
  await Promise.all([
    fillSelect("in-brand", "brands"),
    fillSelect("in-type", "printer_types"),
    fillSelect("in-status", "statuses"),
    fillSelect("in-location", "locations"),
  ]);
}

async function refreshAll() {
  selectedPrinterId = null;
  const rows = await (await fetch("https://printers-catalog.onrender.com/api/printers")).json();
  renderPrintersTable(document.getElementById("grid-all"), rows, (id) => (selectedPrinterId = id));
}

async function runSearch() {
  const params = new URLSearchParams({
    model: s("s-model"), brand: s("s-brand"), type: s("s-type"),
    status: s("s-status"), location: s("s-location"),
    minPrice: s("s-min-price"), maxPrice: s("s-max-price"),
    minYear: s("s-min-year"), maxYear: s("s-max-year"),
  });
  const res = await fetch(`https://printers-catalog.onrender.com/api/printers?${params}`);
  const data = await res.json();
  if (!res.ok) return alert(data.error || "Ошибка поиска");
  renderPrintersTable(document.getElementById("grid-search"), data);
}

const s = (id) => document.getElementById(id).value;

document.getElementById("btn-add").onclick = async () => {
  const payload = {
    model: s("in-model"), brand: s("in-brand"), type: s("in-type"),
    status: s("in-status"), location: s("in-location"),
    price: s("in-price"), year: s("in-year"),
  };
  const res = await fetch("https://printers-catalog.onrender.com/api/printers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error || "Ошибка сохранения");
  ["in-model", "in-price", "in-year"].forEach((id) => (document.getElementById(id).value = ""));
  await refreshAll();
  await runSearch();
  alert("Принтер добавлен.");
};

document.getElementById("btn-delete-printer").onclick = async () => {
  if (!selectedPrinterId) return alert("Выберите принтер в таблице.");
  if (!confirm("Удалить принтер?")) return;
  const res = await fetch(`https://printers-catalog.onrender.com/api/printers/${selectedPrinterId}`, { method: "DELETE" });
  const data = await res.json();
  if (data.deleted) {
    await refreshAll();
    await runSearch();
    await refreshLookup();
  }
};

async function refreshLookup() {
  selectedLookupId = null;
  const rows = await (await fetch(`https://printers-catalog.onrender.com/api/lookups/${getLookupKey()}`)).json();
  const tbl = document.getElementById("grid-lookup");
  tbl.innerHTML = `<thead><tr><th>ID</th><th>Значение</th></tr></thead><tbody></tbody>`;
  const tbody = tbl.querySelector("tbody");
  for (const r of rows) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${r.id}</td><td>${r.name}</td>`;
    tr.onclick = () => {
      tbl.querySelectorAll("tr").forEach((x) => x.classList.remove("selected"));
      tr.classList.add("selected");
      selectedLookupId = r.id;
    };
    tbody.appendChild(tr);
  }
}

document.querySelectorAll('input[name="lookup"]').forEach((r) => (r.onchange = refreshLookup));

document.getElementById("btn-lookup-add").onclick = async () => {
  const res = await fetch(`https://printers-catalog.onrender.com/api/lookups/${getLookupKey()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: s("lookup-new") }),
  });
  const data = await res.json();
  alert(data.message);
  if (data.added) {
    document.getElementById("lookup-new").value = "";
    await refreshLookup();
  }
};

document.getElementById("btn-lookup-del").onclick = async () => {
  if (!selectedLookupId) return alert("Выберите запись в таблице справочника.");
  const res = await fetch(`https://printers-catalog.onrender.com/api/lookups/${getLookupKey()}/${selectedLookupId}`, { method: "DELETE" });
  const data = await res.json();
  alert(data.message);
  if (data.deleted) await refreshLookup();
};

document.getElementById("btn-search").onclick = runSearch;

(async () => {
  await reloadCombos();
  await refreshAll();
  await runSearch();
  await refreshLookup();
})();
// --- Tabs switching ---
document.querySelectorAll(".tab-btn[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".tab-btn[data-tab]").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    document.querySelectorAll("[data-panel]").forEach((panel) => {
      panel.classList.toggle("hidden", panel.dataset.panel !== target);
    });
  });
});