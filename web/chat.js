// WhatsApp conversations. This page exists only while the admin has WhatsApp connected in Settings.
let talk = null,
  talkKey = ""; // the open conversation
const chatLead = (c) => data.rows.find((r) => r.id === c.lead),
  phoneText = (p) => (/^\d+$/.test(p) ? "+" + p : "number hidden by WhatsApp");
const chatName = (c) => chatLead(c)?.company || c.name || phoneText(c.phone);
function countChats() {
  const n = (data.wa?.chats || []).filter((c) => c.unread).length;
  if (n) $("tabChats").dataset.n = n;
  else delete $("tabChats").dataset.n;
}
/** Conversations that changed since the last look. */
function newChats(list) {
  if (!data.wa) return;
  const at = new Map(data.wa.chats.map((c) => [c.phone, c]));
  for (const c of list) at.set(c.phone, c);
  data.wa.chats = [...at.values()].sort((a, b) => b.last - a.last);
  countChats();
  if (!$("chats").hidden) {
    drawChatList();
    if (talk && list.some((c) => c.phone === talk.phone)) loadTalk();
  }
}
function drawChats() {
  if (!data.wa) return;
  countChats();
  drawChatList();
  if (talk) loadTalk();
}
function drawChatList() {
  const q = $("chQ").value.trim().toLowerCase(),
    all = data.wa.chats,
    list = all.filter((c) => c.last && [chatName(c), c.name, c.phone, c.line].join(" ").toLowerCase().includes(q));
  $("chMeta").textContent =
    `WhatsApp${data.wa.number ? " " + data.wa.number : ""}. New messages appear within 15 seconds.`;
  $("chBox").classList.toggle("open", !!talk);
  $("chList").hidden = !list.length;
  $("chLeft").querySelector(".soft.card")?.remove();
  if (!list.length)
    $("chLeft").append(
      el(
        "p",
        "soft card",
        q
          ? "No conversation matches."
          : "No messages yet. Replies to your business number appear here. To write first, open a lead with a phone number and press “Chat in the app”.",
      ),
    );
  $("chList").replaceChildren(
    ...list.map((c) => {
      const li = el("li", "", ""),
        b = button("", () => {
          openTalk(c.phone);
        }),
        top = el("b", "", "");
      b.dataset.phone = c.phone;
      b.ariaCurrent = String(talk?.phone === c.phone);
      top.append(chatName(c), el("span", "soft", stamp(c.last)));
      b.append(top, el("p", c.unread ? "" : "soft", (c.unread ? "New: " : "") + c.line));
      li.append(b);
      return li;
    }),
  );
}
$("chQ").oninput = drawChatList;
/** Opens the conversation with a number, with a text already typed if there is one. */
function openChat(phone, text = "", r) {
  if (!data.wa) return;
  talk = { phone, lead: r?.id || "" };
  talkKey = "";
  show("chats");
  if (text)
    setTimeout(() => {
      const a = $("chTalk").querySelector("textarea");
      if (a) a.value = text;
    }, 0);
  talk.text = text;
}
const chatButton = (r) => button("Chat in the app", () => openChat(dial(r.sheet.phone), "", r));
function openTalk(phone) {
  talk = { phone };
  talkKey = "";
  drawChatList();
  loadTalk();
  if (innerWidth < 800) scrollTo(0, 0);
}
function closeTalk() {
  const p = talk?.phone;
  talk = null;
  $("chTalk").hidden = true;
  drawChatList();
  [...$("chList").querySelectorAll("button")].find((b) => b.dataset.phone === p)?.focus();
}
const STATUS_TEXT = { sending: "Sending", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Not delivered" };
async function loadTalk() {
  const mine = talk;
  if (!mine) return;
  try {
    const t = await api("/chat?phone=" + encodeURIComponent(mine.phone));
    if (talk !== mine) return;
    Object.assign(mine, t);
    const c = data.wa?.chats.find((x) => x.phone === t.phone);
    if (c) c.unread = false;
    countChats();
    drawChatList();
    drawTalk();
  } catch (x) {
    if (talk !== mine) return;
    $("chTalk").hidden = false;
    $("chTalk").replaceChildren(
      el("p", "hot", x.status ? x.message : "The server could not be reached."),
      button("Close this conversation", closeTalk),
    );
  }
}
function drawTalk() {
  const t = talk,
    r = t.lead && data.rows.find((x) => x.id === t.lead),
    free = t.until > Date.now(),
    box = $("chTalk"),
    key = [t.phone, free, t.stopped, !!t.agreed, data.wa.templates.length].join("|");
  box.hidden = false;
  const log = el("div", "bubbles", "");
  log.tabIndex = 0;
  log.setAttribute("role", "log");
  log.ariaLabel = "Messages";
  log.append(
    ...(t.messages.length
      ? t.messages.map((m) => {
          const b = el("div", "bubble" + (m.out ? " mine" : ""), m.text);
          b.append(
            el(
              "small",
              m.status === "failed" ? "hot" : "",
              [m.out && m.who, stamp(m.at), m.out && STATUS_TEXT[m.status], m.error].filter(Boolean).join(" · "),
            ),
          );
          return b;
        })
      : [el("p", "soft", "No messages with this number yet.")]),
  );
  // What someone is typing stays while new messages come in.
  if (talkKey === key && box.querySelector(".bubbles")) {
    box.querySelector(".bubbles").replaceWith(log);
    log.scrollTop = log.scrollHeight;
    return;
  }
  const typed =
    box.querySelector("textarea")?.dataset.phone === t.phone ? box.querySelector("textarea").value : t.text || "";
  t.text = "";
  talkKey = key;
  const head = el("div", "acts", "");
  if (r) head.append(button(`Open ${r.company}`, () => openLead(r, "")));
  else if (/^\d+$/.test(t.phone)) {
    if (can("add"))
      head.append(
        button("Add to leads", () => addForm({ name: t.name, phone: "+" + t.phone, source: "Wrote on WhatsApp" })),
      );
  }
  if (!r && can("all")) {
    const [f, x] = field("Or put it on a lead you have", "input", "", () => {}),
      l = el("datalist", "", "");
    l.id = "chLeads";
    l.append(...data.rows.filter((o) => o.company).map((o) => new Option(o.company)));
    x.setAttribute("list", "chLeads");
    x.onchange = async () => {
      const o = data.rows.find((o) => o.company === x.value);
      if (!o) return;
      try {
        await api("/chat/link", { phone: t.phone, id: o.id });
        await look();
        talkKey = "";
        loadTalk();
        tellAll(`This conversation is now on ${o.company}.`);
      } catch (e) {
        tellAll(e.message);
      }
    };
    head.append(f, l);
  }
  head.append(button("Close this conversation", closeTalk));
  const parts = [
    el("h2", "", r?.company || t.name || phoneText(t.phone)),
    el(
      "p",
      "soft",
      [t.name && r && t.name, phoneText(t.phone), free && `Free messages until ${stamp(t.until)}`]
        .filter(Boolean)
        .join(" · "),
    ),
    head,
    log,
  ];
  if (t.stopped)
    parts.push(
      el("p", "hot", "This person asked to stop, so the app sends nothing to them."),
      button("They want messages again", async () => {
        if (!confirm("Did this person tell you that they want messages again?")) return;
        try {
          await api("/chat/resume", { phone: t.phone });
          talkKey = "";
          loadTalk();
        } catch (e) {
          tellAll(e.message);
        }
      }),
    );
  else parts.push(free ? replyForm(t, typed) : templateForm(t, r));
  box.replaceChildren(...parts);
  log.scrollTop = log.scrollHeight;
}
/** Sends, and keeps the text when it did not work. */
async function sendChat(t, body, said, b, done) {
  b.disabled = true;
  said.className = "soft";
  said.textContent = "Sending…";
  try {
    const a = await api("/chat", { phone: t.phone, lead: t.lead || undefined, ...body });
    t.lead = a.lead || t.lead;
    said.textContent = "Sent.";
    done();
    talk === t && (await look());
    if (talk === t) await loadTalk();
  } catch (x) {
    said.className = "hot";
    said.textContent = x.status
      ? x.message
      : "The server could not be reached. Look at the conversation before you send it again.";
    if (x.status === 502 && talk === t) loadTalk();
  }
  b.disabled = false;
}
function replyForm(t, typed) {
  const form = el("form", "", ""),
    [f, a] = field("Your message", "textarea", typed, () => {}),
    b = el("button", "main", "Send on WhatsApp"),
    said = el("p", "soft", ""),
    acts = el("div", "acts", "");
  a.rows = 3;
  a.maxLength = 4096;
  a.required = true;
  a.dataset.phone = t.phone;
  said.setAttribute("role", "status");
  acts.append(b);
  form.append(f, acts, said);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (a.value.trim())
      sendChat(t, { text: a.value }, said, b, () => {
        a.value = "";
      });
  };
  return form;
}
function templateForm(t, r) {
  const list = data.wa.templates,
    box = el("div", "", ""),
    known = t.messages.some((m) => !m.out) || t.agreed;
  box.append(
    el(
      "p",
      "soft",
      t.messages.some((m) => !m.out)
        ? "More than 24 hours have passed since they last wrote. WhatsApp now accepts only an approved template from a business number."
        : "They have not written to your business number yet. WhatsApp accepts only an approved template as a first message, and only to people who agreed to it.",
    ),
  );
  const own = el("a", "btn", "Open the chat on your own WhatsApp instead");
  if (/^\d+$/.test(t.phone)) {
    own.href = "https://wa.me/" + t.phone;
    own.target = "_blank";
    own.rel = "noreferrer";
    if (r)
      own.onclick = () => {
        seen(r, "whatsapp");
        sentAsk(r);
      };
  }
  if (!list.length) {
    box.append(
      el(
        "p",
        "",
        "There is no approved template yet. The admin adds them in Settings, under Connections, WhatsApp messages.",
      ),
      own.href ? own : "",
    );
    return box;
  }
  const form = el("form", "grid", ""),
    [f, pick] = field(
      "Approved template",
      "select",
      list[0].key,
      () => draw_(),
      list.map((x) => [x.key, `${x.name} (${x.language})${x.kind ? ", " + x.kind : ""}`]),
    ),
    fields = el("div", "grid wide", ""),
    show_ = el("p", "bubble mine wide", ""),
    b = el("button", "main", "Send this template"),
    said = el("p", "soft wide", "");
  let at = [];
  f.classList.add("wide");
  said.setAttribute("role", "status");
  const chosen = () => list.find((x) => x.key === pick.value);
  const see = () => {
    const c = chosen();
    show_.textContent = c.blanks.reduce(
      (s, k, i) => s.replaceAll(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, "g"), () => at[i].value || `[${k}]`),
      c.body,
    );
  };
  const draw_ = () => {
    const c = chosen(),
      guess = [r?.own?.name?.split(" ")[0] || t.name?.split(" ")[0], r?.company];
    at = [];
    fields.replaceChildren(
      ...c.blanks.map((k, i) => {
        const [g, x] = field(
          /^\d+$/.test(k) ? `Blank ${k}` : title(k.replaceAll("_", " ")),
          "input",
          (/company|business/.test(k) ? r?.company : /name/.test(k) ? guess[0] : /^\d+$/.test(k) ? guess[i] : "") || "",
          () => {},
        );
        x.required = true;
        x.maxLength = 900;
        x.oninput = see;
        at.push(x);
        return g;
      }),
    );
    see();
  };
  form.append(f, fields, show_);
  let agreed;
  if (!known) {
    const [l, x] = tick("This person agreed to get WhatsApp messages from us", false);
    x.required = true;
    const d = el("div", "ticks wide", "");
    d.append(l);
    agreed = x;
    form.append(d);
  }
  const acts = el("div", "acts wide", "");
  acts.append(b, ...(own.href ? [own] : []));
  form.append(acts, said);
  form.onsubmit = (e) => {
    e.preventDefault();
    sendChat(
      t,
      { template: pick.value, values: at.map((x) => x.value), agreed: agreed?.checked || undefined },
      said,
      b,
      () => {},
    );
  };
  draw_();
  box.append(form);
  return box;
}
