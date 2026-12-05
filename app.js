/* 치이카와 굿즈 찾기 · 초판
 * 흐름: 사진 업로드 -> (Supabase Storage 저장) -> /api/classify 로 모델 호출 -> 후보 표시
 *       -> 상품 상세에서 정품 판매처 가격을 낮은 순으로 보여줌
 * 모델이 아직 연결되지 않았으면 전체 굿즈 목록에서 직접 고르게 안내한다.
 */
(() => {
  const cfg = window.APP_CONFIG || {};
  const sb = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  const $ = (s) => document.querySelector(s);
  const won = (n) => (n == null ? "가격 정보 없음" : n.toLocaleString("ko-KR") + "원");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 0x3) | 0x8).toString(16); }));

  const state = {
    products: [],
    byJan: new Map(),
    q: "", character: "", category: "", sort: "price", shown: 24,
    file: null, blob: null,
    searchId: null,
    pickMode: false,
    current: null,
  };

  function toast(msg, ms = 2600) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }

  // ---------------- 데이터 ----------------
  async function loadProducts() {
    $("#grid").innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
    let rows = [];
    try {
      if (sb) {
        const { data, error } = await sb.from("products").select("*, offers(*)").limit(2000);
        if (error) throw error;
        rows = data;
        $("#data-source").textContent = "데이터: Supabase (" + rows.length + "개 상품)";
      } else {
        rows = await (await fetch("data/products.json")).json();
        $("#data-source").textContent = "데모 모드: Supabase 연결 전이라 내장 데이터로 보여주고 있어요.";
      }
    } catch (e) {
      console.error(e);
      rows = await (await fetch("data/products.json")).json();
      $("#data-source").textContent = "Supabase 연결에 실패해 내장 데이터로 보여주고 있어요.";
    }
    rows.forEach((p) => {
      p.offers = (p.offers || []).slice().sort((a, b) => a.price_krw - b.price_krw);
      p.min_price = p.offers.length ? p.offers[0].price_krw : null;
      state.byJan.set(p.jan, p);
    });
    state.products = rows;
    renderCatalog();
  }

  // ---------------- 카드 ----------------
  function cardHTML(p, extra = {}) {
    const badge = extra.score != null
      ? `<span class="badge score">일치도 ${Math.round(extra.score * 100)}%</span>`
      : `<span class="badge ch-${esc(p.character)}">${esc(p.character)} · ${esc(p.category)}</span>`;
    const pre = p.is_preorder ? '<span class="badge right">예약</span>' : "";
    return `<button class="card" data-jan="${esc(p.jan)}">
      <div class="thumb">${badge}${pre}<img loading="lazy" src="${esc(p.image_url)}" alt="${esc(p.name_ko)}" referrerpolicy="no-referrer"></div>
      <div class="body">
        <p class="name">${esc(p.name_ko)}</p>
        <p class="price">${p.min_price != null ? won(p.min_price) + "<small>부터</small>" : '<span class="muted">가격 정보 없음</span>'}</p>
      </div>
    </button>`;
  }

  function filtered() {
    const q = state.q.trim().toLowerCase();
    let list = state.products.filter((p) =>
      (!state.character || p.character === state.character) &&
      (!state.category || p.category === state.category) &&
      (!q || [p.name_ko, p.name_ja, p.jan].some((v) => (v || "").toLowerCase().includes(q)))
    );
    const s = state.sort;
    list.sort((a, b) =>
      s === "price" ? (a.min_price ?? 1e12) - (b.min_price ?? 1e12)
      : s === "new" ? String(b.released_on || "").localeCompare(String(a.released_on || ""))
      : a.name_ko.localeCompare(b.name_ko, "ko"));
    return list;
  }

  function renderCatalog() {
    const list = filtered();
    $("#catalog-count").textContent = `${list.length}개`;
    $("#grid").innerHTML = list.length
      ? list.slice(0, state.shown).map((p) => cardHTML(p)).join("")
      : '<p class="muted">검색 결과가 없어요. 다른 단어로 찾아보세요.</p>';
    $("#btn-more").hidden = list.length <= state.shown;
  }

  // ---------------- 상세 ----------------
  function openDetail(jan) {
    const p = state.byJan.get(jan);
    if (!p) return;
    state.current = p;
    $("#d-tag").textContent = `${p.character} · ${p.category}${p.is_preorder ? " · 예약상품" : ""}`;
    $("#d-name").textContent = p.name_ko;
    $("#d-name-ja").textContent = p.name_ja || "";
    $("#d-jan").textContent = "JAN " + p.jan;
    const imgs = (p.images && p.images.length ? p.images : [p.image_url]);
    $("#d-img").src = imgs[0];
    $("#d-img").alt = p.name_ko;
    $("#d-thumbs").innerHTML = imgs.map((u, i) => `<img src="${esc(u)}" data-i="${i}" class="${i ? "" : "on"}" referrerpolicy="no-referrer" alt="">`).join("");
    $("#d-offers").innerHTML = p.offers.length
      ? p.offers.map((o, i) => `<li class="offer ${i === 0 ? "best" : ""}">
          <span class="rank">${i + 1}</span>
          <div><div class="shop">${esc(o.shop)}${o.is_official ? " · 공식" : ""}</div>
            <div class="meta">${o.in_stock ? "구매 가능" : "품절 또는 예약 마감"}${o.note ? " · " + esc(o.note) : ""}</div></div>
          <div class="right"><div class="p">${won(o.price_krw)}</div>${o.url ? `<a href="${esc(o.url)}" target="_blank" rel="noopener">사러 가기 →</a>` : ""}</div>
        </li>`).join("")
      : '<li class="muted">아직 등록된 정품 판매처가 없어요.</li>';
    const kw = encodeURIComponent(("치이카와 " + p.name_ko.replace(/[()]/g, " ")).replace(/\s+/g, " ").trim());
    $("#d-ext").innerHTML = `
      <a href="https://kream.co.kr/search?keyword=${kw}" target="_blank" rel="noopener">KREAM에서 시세 보기</a>
      ${p.official_url ? `<a href="${esc(p.official_url)}" target="_blank" rel="noopener">공식몰 상품 페이지</a>` : ""}`;
    $("#d-pick").hidden = !state.pickMode;
    $("#detail").showModal();
  }

  // ---------------- 업로드 ----------------
  function setFile(f) {
    if (!f || !f.type.startsWith("image/")) return toast("이미지 파일만 올릴 수 있어요");
    state.file = f;
    const url = URL.createObjectURL(f);
    $("#preview").src = url; $("#preview").hidden = false;
    $("#drop-empty").hidden = true;
    $("#btn-find").disabled = false; $("#btn-reset").hidden = false;
  }

  function resetUpload() {
    state.file = null; state.searchId = null; state.pickMode = false;
    $("#file").value = ""; $("#preview").hidden = true; $("#drop-empty").hidden = false;
    $("#btn-find").disabled = true; $("#btn-reset").hidden = true;
    $("#result").hidden = true;
  }

  async function shrink(file, max = 1024) {
    const bm = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bm.width, bm.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bm.width * s); c.height = Math.round(bm.height * s);
    c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
  }

  const blobToB64 = (b) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(",")[1]); fr.readAsDataURL(b); });

  async function findGoods() {
    if (!state.file) return;
    const btn = $("#btn-find");
    btn.classList.add("loading"); btn.disabled = true;
    try {
      const blob = await shrink(state.file);
      state.searchId = uuid();
      let imagePath = null;
      if (sb) {
        imagePath = `${new Date().toISOString().slice(0, 10)}/${state.searchId}.jpg`;
        const up = await sb.storage.from("uploads").upload(imagePath, blob, { contentType: "image/jpeg" });
        if (up.error) { console.warn(up.error); imagePath = null; }
        const ins = await sb.from("searches").insert({ id: state.searchId, image_path: imagePath });
        if (ins.error) console.warn(ins.error);
      }
      let res = { ready: false };
      try {
        const body = imagePath ? { search_id: state.searchId, image_path: imagePath }
                               : { search_id: state.searchId, image_base64: await blobToB64(blob) };
        const r = await fetch("/api/classify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (r.ok) res = await r.json();
      } catch (e) { console.warn("classify 호출 실패", e); }
      showResult(res);
    } finally {
      btn.classList.remove("loading"); btn.disabled = false;
    }
  }

  function showResult(res) {
    $("#result").hidden = false;
    state.pickMode = true;
    const cands = (res.candidates || []).map((c) => ({ p: state.byJan.get(c.jan), score: c.score })).filter((c) => c.p);
    if (res.ready && cands.length) {
      $("#result-sub").textContent = "맞는 상품을 눌러 정품 최저가를 확인하세요.";
      $("#candidates").innerHTML = cands.slice(0, 3).map((c) => cardHTML(c.p, { score: c.score })).join("");
    } else {
      $("#result-sub").textContent = "";
      $("#candidates").innerHTML = `<div class="notice" style="grid-column:1/-1">
        <b>AI 상품 인식은 준비 중이에요</b>
        아래 전체 굿즈에서 같은 상품을 골라주시면 정품 최저가를 보여드릴게요. 고른 결과는 인식 모델을 학습하는 데 쓰여요.
      </div>`;
      setTimeout(() => $("#catalog").scrollIntoView({ behavior: "smooth" }), 400);
    }
    $("#result").scrollIntoView({ behavior: "smooth" });
  }

  async function pickCurrent() {
    const p = state.current;
    if (!p) return;
    if (sb && state.searchId) {
      const { error } = await sb.from("feedback").insert({ search_id: state.searchId, chosen_jan: p.jan });
      if (error) console.warn(error);
    }
    toast("알려주셔서 고마워요! 모델 학습에 쓸게요");
    $("#d-pick").hidden = true;
  }

  // ---------------- 이벤트 ----------------
  $("#file").addEventListener("change", (e) => setFile(e.target.files[0]));
  const dz = $("#dropzone");
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("over"); }));
  dz.addEventListener("drop", (e) => setFile(e.dataTransfer.files[0]));
  $("#btn-find").addEventListener("click", findGoods);
  $("#btn-reset").addEventListener("click", resetUpload);

  $("#q").addEventListener("input", (e) => { state.q = e.target.value; state.shown = 24; renderCatalog(); });
  $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; renderCatalog(); });
  $("#chips-category").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    document.querySelectorAll("#chips-category .chip").forEach((c) => c.classList.toggle("on", c === b));
    state.category = b.dataset.v; state.shown = 24; renderCatalog();
  });
  $("#chips-character").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    document.querySelectorAll("#chips-character .chip").forEach((c) => c.classList.toggle("on", c === b));
    state.character = b.dataset.v; state.shown = 24; renderCatalog();
  });
  $("#btn-more").addEventListener("click", () => { state.shown += 24; renderCatalog(); });

  document.addEventListener("click", (e) => {
    const card = e.target.closest(".card");
    if (card) openDetail(card.dataset.jan);
    const th = e.target.closest("#d-thumbs img");
    if (th) {
      $("#d-img").src = th.src;
      document.querySelectorAll("#d-thumbs img").forEach((i) => i.classList.toggle("on", i === th));
    }
  });
  $("#detail-close").addEventListener("click", () => $("#detail").close());
  $("#detail").addEventListener("click", (e) => { if (e.target.id === "detail") $("#detail").close(); });
  $("#d-pick").addEventListener("click", pickCurrent);

  loadProducts();
})();
