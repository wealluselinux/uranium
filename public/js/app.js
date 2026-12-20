(() => {
  const SEED_COLORS = {
    sage: "#4C8C2B",
    lavender: "#6750A4",
    ocean: "#0061A4",
    cyan: "#007BA7",
    coral: "#B04A4F",
  };

  const state = {
    me: null,
    servers: [],
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    notifications: [],
    unreadCount: 0,
    view: { mode: "home", serverId: null, channelId: null, friendId: null },
    messages: [],
    ws: null,
    serverIconDataUrl: "",
    serverIconSeed: "sage",
    settingsIconDataUrl: "",
    settingsIconSeed: "sage",
    settingsBannerDataUrl: "",
  };

  // DOM references
  const serverRailList = document.getElementById("serverRailList");
  const homeRailBtn = document.getElementById("homeRailBtn");
  const openCreateServerBtn = document.getElementById("openCreateServerBtn");
  const notifToggleBtn = document.getElementById("notifToggleBtn");
  const notifBadge = document.getElementById("notifBadge");
  const notifPanel = document.getElementById("notifPanel");
  const notifList = document.getElementById("notifList");
  const notifCountText = document.getElementById("notifCountText");

  const wsDrawer = document.getElementById("wsDrawer");
  const drawerBanner = document.getElementById("drawerBanner");
  const drawerTitle = document.getElementById("drawerTitle");
  const drawerHeaderActions = document.getElementById("drawerHeaderActions");
  const drawerContent = document.getElementById("drawerContent");

  const stageHeaderTitle = document.getElementById("stageHeaderTitle");
  const stageTopic = document.getElementById("stageTopic");
  const copyInviteBtn = document.getElementById("copyInviteBtn");
  const inviteCodeLabel = document.getElementById("inviteCodeLabel");
  const emptyStateView = document.getElementById("emptyStateView");
  const chatView = document.getElementById("chatView");
  const messagesFeed = document.getElementById("messagesFeed");
  const messageForm = document.getElementById("messageForm");
  const messageInput = document.getElementById("messageInput");

  const modalBackdrop = document.getElementById("modalBackdrop");
  const addFriendModal = document.getElementById("addFriendModal");
  const serverModal = document.getElementById("serverModal");
  const channelModal = document.getElementById("channelModal");
  const serverSettingsModal = document.getElementById("serverSettingsModal");
  const snackbar = document.getElementById("snackbar");

  let snackbarTimer = null;
  function showToast(text) {
    snackbar.textContent = text;
    snackbar.hidden = false;
    clearTimeout(snackbarTimer);
    snackbarTimer = setTimeout(() => {
      snackbar.hidden = true;
    }, 3200);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function slugify(raw) {
    return String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-\s]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32);
  }

  function getInviteUrl(server) {
    const slug = server.inviteSlug || server.inviteCode;
    return `${window.location.origin}/invite/${slug}`;
  }

  function formatTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  function channelIconName(type) {
    if (type === "announcement") return "campaign";
    if (type === "forum") return "forum";
    return "tag";
  }

  function buildAvatarEl(avatarUrl, seed, label, sizeClass = "msg-avatar") {
    const div = document.createElement("div");
    div.className = sizeClass;
    if (avatarUrl) {
      const img = document.createElement("img");
      img.src = avatarUrl;
      img.alt = label;
      div.appendChild(img);
    } else {
      div.textContent = (label || "?").charAt(0).toUpperCase();
      div.style.background = SEED_COLORS[seed] || SEED_COLORS.sage;
      div.style.color = "#FFFFFF";
    }
    return div;
  }

  function resizeSquareImage(file, size = 256) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Unsupported image format."));
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          const dataUrl = canvas.toDataURL("image/webp", 0.82);
          resolve(dataUrl.startsWith("data:image/webp") ? dataUrl : canvas.toDataURL("image/jpeg", 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function resizeBannerImage(file, width = 960, height = 360) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read banner image."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Unsupported image format."));
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");

          const targetRatio = width / height;
          const srcRatio = img.width / img.height;
          let sx = 0, sy = 0, sw = img.width, sh = img.height;
          if (srcRatio > targetRatio) {
            sw = img.height * targetRatio;
            sx = (img.width - sw) / 2;
          } else {
            sh = img.width / targetRatio;
            sy = (img.height - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/webp", 0.8);
          resolve(dataUrl.startsWith("data:image/webp") ? dataUrl : canvas.toDataURL("image/jpeg", 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // =========================================================================
  // Modals
  // =========================================================================
  function closeAllModals() {
    modalBackdrop.hidden = true;
    addFriendModal.hidden = true;
    serverModal.hidden = true;
    channelModal.hidden = true;
    serverSettingsModal.hidden = true;
  }

  function openModal(dialogEl) {
    closeAllModals();
    notifPanel.hidden = true;
    modalBackdrop.hidden = false;
    dialogEl.hidden = false;
    const input = dialogEl.querySelector("input:not([type='hidden']):not([type='radio'])");
    if (input) input.focus();
  }

  modalBackdrop.addEventListener("click", closeAllModals);
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", closeAllModals);
  });

  // =========================================================================
  // Data Fetching
  // =========================================================================
  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Request failed.");
    }
    return data;
  }

  async function refreshServers() {
    const data = await api("/api/servers");
    state.servers = data.servers || [];
    renderServerRail();
    if (state.view.mode === "server") {
      const current = state.servers.find((s) => s.id === state.view.serverId);
      if (!current) {
        selectHome();
      } else {
        renderDrawer();
        renderStageHeader();
      }
    }
  }

  async function refreshFriends() {
    const data = await api("/api/friends");
    state.friends = data.friends || [];
    state.incomingRequests = data.incoming || [];
    state.outgoingRequests = data.outgoing || [];
    if (state.view.mode === "home" || state.view.mode === "dm") {
      renderDrawer();
    }
  }

  async function refreshNotifications() {
    const data = await api("/api/notifications");
    state.notifications = data.notifications || [];
    state.unreadCount = data.unreadCount || 0;
    renderNotifications();
  }

  // =========================================================================
  // Rendering — Rail, Drawer, Stage, Messages, Notifications
  // =========================================================================
  function renderServerRail() {
    homeRailBtn.classList.toggle("active", state.view.mode === "home" || state.view.mode === "dm");
    serverRailList.innerHTML = "";

    for (const server of state.servers) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-btn" + (state.view.mode === "server" && state.view.serverId === server.id ? " active" : "");
      btn.title = server.name;

      if (server.iconUrl) {
        const img = document.createElement("img");
        img.src = server.iconUrl;
        img.alt = server.name;
        btn.appendChild(img);
      } else {
        btn.textContent = server.name.slice(0, 2).toUpperCase();
        btn.style.background = SEED_COLORS[server.iconSeed] || SEED_COLORS.sage;
        btn.style.color = "#FFFFFF";
      }

      btn.addEventListener("click", () => selectServer(server.id));
      serverRailList.appendChild(btn);
    }
  }

  function renderDrawer() {
    drawerContent.innerHTML = "";

    if (state.view.mode === "server") {
      const server = state.servers.find((s) => s.id === state.view.serverId);
      if (!server) return;

      if (server.bannerUrl) {
        drawerBanner.hidden = false;
        drawerBanner.style.backgroundImage = `url("${server.bannerUrl}")`;
      } else {
        drawerBanner.hidden = true;
        drawerBanner.style.backgroundImage = "";
      }

      drawerTitle.textContent = server.name;
      drawerHeaderActions.innerHTML = "";

      if (server.role === "owner" || server.role === "admin") {
        const settingsBtn = document.createElement("button");
        settingsBtn.type = "button";
        settingsBtn.className = "md-icon-btn";
        settingsBtn.title = "Server settings";
        settingsBtn.innerHTML = '<span class="material-symbols-rounded">settings</span>';
        settingsBtn.addEventListener("click", () => openServerSettingsModal(server));
        drawerHeaderActions.appendChild(settingsBtn);
      }

      const addChBtn = document.createElement("button");
      addChBtn.type = "button";
      addChBtn.className = "md-icon-btn";
      addChBtn.title = "Create channel";
      addChBtn.innerHTML = '<span class="material-symbols-rounded">add</span>';
      addChBtn.addEventListener("click", openCreateChannelModal);
      drawerHeaderActions.appendChild(addChBtn);

      if (server.description) {
        const desc = document.createElement("div");
        desc.className = "drawer-server-desc";
        desc.textContent = server.description;
        drawerContent.appendChild(desc);
      }

      const label = document.createElement("div");
      label.className = "drawer-section-label";
      label.innerHTML = `<span>Channels</span><span>${server.channels.length}</span>`;
      drawerContent.appendChild(label);

      for (const ch of server.channels) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "drawer-item" + (state.view.channelId === ch.id ? " active" : "");

        const left = document.createElement("div");
        left.className = "drawer-item-left";
        left.innerHTML = `<span class="material-symbols-rounded">${channelIconName(ch.type)}</span><span class="drawer-item-label">${escapeHtml(ch.name)}</span>`;
        item.appendChild(left);

        if ((server.role === "owner" || server.role === "admin") && server.channels.length > 1) {
          const delBtn = document.createElement("span");
          delBtn.className = "md-icon-btn delete-ch-btn";
          delBtn.title = "Delete channel";
          delBtn.innerHTML = '<span class="material-symbols-rounded">delete</span>';
          delBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            if (!confirm(`Delete #${ch.name}?`)) return;
            try {
              await api(`/api/servers/${server.id}/channels/${ch.id}`, { method: "DELETE" });
              showToast(`Deleted #${ch.name}`);
            } catch (err) {
              showToast(err.message);
            }
          });
          item.appendChild(delBtn);
        }

        item.addEventListener("click", () => {
          selectChannel(server.id, ch.id);
          wsDrawer.classList.remove("open");
        });
        drawerContent.appendChild(item);
      }

      const memberInfo = document.createElement("div");
      memberInfo.className = "drawer-section-label";
      memberInfo.style.marginTop = "14px";
      memberInfo.innerHTML = `<span>Members</span><span>${server.memberCount}</span>`;
      drawerContent.appendChild(memberInfo);
      return;
    }

    // Home / Friends Drawer
    drawerBanner.hidden = true;
    drawerBanner.style.backgroundImage = "";
    drawerTitle.textContent = "Friends";
    drawerHeaderActions.innerHTML = "";

    const addFrBtn = document.createElement("button");
    addFrBtn.type = "button";
    addFrBtn.className = "md-icon-btn";
    addFrBtn.title = "Add friend";
    addFrBtn.innerHTML = '<span class="material-symbols-rounded">person_add</span>';
    addFrBtn.addEventListener("click", openAddFriendModal);
    drawerHeaderActions.appendChild(addFrBtn);

    if (state.incomingRequests.length > 0) {
      const pendingBtn = document.createElement("button");
      pendingBtn.type = "button";
      pendingBtn.className = "drawer-item";
      pendingBtn.innerHTML = `
        <div class="drawer-item-left">
          <span class="material-symbols-rounded filled">notifications_active</span>
          <span class="drawer-item-label">${state.incomingRequests.length} pending request${state.incomingRequests.length > 1 ? "s" : ""}</span>
        </div>
      `;
      pendingBtn.addEventListener("click", () => {
        notifPanel.hidden = false;
      });
      drawerContent.appendChild(pendingBtn);
    }

    const dmLabel = document.createElement("div");
    dmLabel.className = "drawer-section-label";
    dmLabel.innerHTML = `<span>Direct Messages</span><span>${state.friends.length}</span>`;
    drawerContent.appendChild(dmLabel);

    if (state.friends.length === 0) {
      const empty = document.createElement("div");
      empty.className = "drawer-empty";
      empty.textContent = "No friends yet. Add someone by their @username to start chatting!";
      drawerContent.appendChild(empty);
      return;
    }

    for (const f of state.friends) {
      const u = f.user;
      const item = document.createElement("button");
      item.type = "button";
      item.className = "drawer-item" + (state.view.mode === "dm" && state.view.friendId === u.id ? " active" : "");

      const left = document.createElement("div");
      left.className = "drawer-item-left";
      left.appendChild(buildAvatarEl(u.avatarUrl, u.avatarSeed, u.displayName, "msg-avatar"));

      const meta = document.createElement("div");
      meta.style.minWidth = "0";
      meta.innerHTML = `<span class="drawer-item-label" style="display:block;">${escapeHtml(u.displayName)}</span><span class="drawer-item-sub">@${escapeHtml(u.username)}</span>`;
      left.appendChild(meta);
      item.appendChild(left);

      const dot = document.createElement("span");
      dot.className = "online-dot" + (u.online ? " online" : "");
      item.appendChild(dot);

      item.addEventListener("click", () => {
        selectFriendDm(u.id);
        wsDrawer.classList.remove("open");
      });
      drawerContent.appendChild(item);
    }
  }

  function renderStageHeader() {
    if (state.view.mode === "server") {
      const server = state.servers.find((s) => s.id === state.view.serverId);
      const channel = server?.channels.find((c) => c.id === state.view.channelId);
      if (server && channel) {
        stageHeaderTitle.innerHTML = `<span class="material-symbols-rounded">${channelIconName(channel.type)}</span><span>${escapeHtml(channel.name)}</span>`;
        stageTopic.textContent = channel.topic || "";
        copyInviteBtn.hidden = false;
        inviteCodeLabel.textContent = `Invite · ${server.inviteSlug || server.inviteCode}`;
        messageInput.placeholder = `Message #${channel.name}...`;
        return;
      }
    }

    if (state.view.mode === "dm") {
      const friendEntry = state.friends.find((f) => f.user.id === state.view.friendId);
      if (friendEntry) {
        const u = friendEntry.user;
        stageHeaderTitle.innerHTML = `<span class="material-symbols-rounded">alternate_email</span><span>${escapeHtml(u.displayName)}</span>`;
        stageTopic.textContent = u.bio || `@${u.username}`;
        copyInviteBtn.hidden = true;
        messageInput.placeholder = `Message @${u.username}...`;
        return;
      }
    }

    stageHeaderTitle.innerHTML = `<span class="material-symbols-rounded">group</span><span>Home</span>`;
    stageTopic.textContent = "";
    copyInviteBtn.hidden = true;
  }

  function renderMessages() {
    messagesFeed.innerHTML = "";

    const banner = document.createElement("div");
    banner.className = "chat-welcome-banner";
    if (state.view.mode === "server") {
      const server = state.servers.find((s) => s.id === state.view.serverId);
      const channel = server?.channels.find((c) => c.id === state.view.channelId);
      banner.innerHTML = `<h3>Welcome to #${escapeHtml(channel?.name || "channel")}</h3><p>${escapeHtml(channel?.topic || "This is the start of the channel. Say hello!")}</p>`;
    } else if (state.view.mode === "dm") {
      const friendEntry = state.friends.find((f) => f.user.id === state.view.friendId);
      banner.innerHTML = `<h3>${escapeHtml(friendEntry?.user.displayName || "Direct Message")}</h3><p>This is the beginning of your direct message history with @${escapeHtml(friendEntry?.user.username || "")}.</p>`;
    }
    messagesFeed.appendChild(banner);

    for (const msg of state.messages) {
      messagesFeed.appendChild(createMessageNode(msg));
    }

    messagesFeed.scrollTop = messagesFeed.scrollHeight;
  }

  function createMessageNode(msg) {
    const isOwn = state.me && msg.author.id === state.me.id;
    const row = document.createElement("div");
    row.className = "chat-msg" + (isOwn ? " own" : "");

    row.appendChild(buildAvatarEl(msg.author.avatarUrl, msg.author.avatarSeed, msg.author.displayName));

    const body = document.createElement("div");
    body.className = "chat-msg-body";

    const meta = document.createElement("div");
    meta.className = "chat-msg-meta";
    meta.innerHTML = `<strong>${escapeHtml(msg.author.displayName)}</strong><span class="handle">@${escapeHtml(msg.author.username)}</span><time>${escapeHtml(formatTime(msg.createdAt))}</time>`;

    const text = document.createElement("div");
    text.className = "chat-msg-text";
    text.textContent = msg.content;

    body.appendChild(meta);
    body.appendChild(text);
    row.appendChild(body);
    return row;
  }

  function renderNotifications() {
    if (state.unreadCount > 0) {
      notifBadge.hidden = false;
      notifBadge.textContent = state.unreadCount > 99 ? "99+" : String(state.unreadCount);
    } else {
      notifBadge.hidden = true;
    }

    notifCountText.textContent = `${state.unreadCount} unread`;
    notifList.innerHTML = "";

    if (state.notifications.length === 0) {
      notifList.innerHTML = '<div class="notif-empty">No notifications yet. Friend requests will show up right here!</div>';
      return;
    }

    for (const n of state.notifications) {
      const card = document.createElement("div");
      card.className = "notif-item" + (!n.read ? " unread" : "");

      const top = document.createElement("div");
      top.className = "notif-item-top";

      if (n.actor) {
        top.appendChild(buildAvatarEl(n.actor.avatarUrl, n.actor.avatarSeed, n.actor.displayName));
      }

      const info = document.createElement("div");
      info.innerHTML = `<div class="notif-item-title">${escapeHtml(n.title)}</div><div class="notif-item-body">${escapeHtml(n.body)}</div>`;
      top.appendChild(info);
      card.appendChild(top);

      if (n.type === "friend_request" && n.friendshipStatus === "pending" && n.referenceId) {
        const actions = document.createElement("div");
        actions.className = "notif-item-actions";

        const acceptBtn = document.createElement("button");
        acceptBtn.type = "button";
        acceptBtn.className = "md-btn md-btn-filled";
        acceptBtn.textContent = "Accept";
        acceptBtn.addEventListener("click", async () => {
          acceptBtn.disabled = true;
          try {
            await api(`/api/friends/${n.referenceId}/accept`, { method: "POST" });
            showToast("Friend request accepted!");
            await Promise.all([refreshFriends(), refreshNotifications()]);
          } catch (err) {
            showToast(err.message);
            acceptBtn.disabled = false;
          }
        });

        const declineBtn = document.createElement("button");
        declineBtn.type = "button";
        declineBtn.className = "md-btn md-btn-tonal";
        declineBtn.textContent = "Decline";
        declineBtn.addEventListener("click", async () => {
          declineBtn.disabled = true;
          try {
            await api(`/api/friends/${n.referenceId}/decline`, { method: "POST" });
            showToast("Friend request declined.");
            await Promise.all([refreshFriends(), refreshNotifications()]);
          } catch (err) {
            showToast(err.message);
            declineBtn.disabled = false;
          }
        });

        actions.appendChild(acceptBtn);
        actions.appendChild(declineBtn);
        card.appendChild(actions);
      }

      notifList.appendChild(card);
    }
  }

  // =========================================================================
  // Navigation Actions
  // =========================================================================
  function selectHome() {
    state.view = { mode: "home", serverId: null, channelId: null, friendId: null };
    state.messages = [];
    emptyStateView.hidden = false;
    chatView.hidden = true;
    renderServerRail();
    renderDrawer();
    renderStageHeader();
  }

  async function selectServer(serverId) {
    const server = state.servers.find((s) => s.id === serverId);
    if (!server) return;
    const firstChannel = server.channels[0];
    if (firstChannel) {
      await selectChannel(server.id, firstChannel.id);
    } else {
      state.view = { mode: "server", serverId: server.id, channelId: null, friendId: null };
      emptyStateView.hidden = false;
      chatView.hidden = true;
      renderServerRail();
      renderDrawer();
      renderStageHeader();
    }
  }

  async function selectChannel(serverId, channelId) {
    state.view = { mode: "server", serverId, channelId, friendId: null };
    emptyStateView.hidden = true;
    chatView.hidden = false;
    renderServerRail();
    renderDrawer();
    renderStageHeader();

    try {
      const data = await api(`/api/channels/${channelId}/messages`);
      state.messages = data.messages || [];
      renderMessages();
      messageInput.focus();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function selectFriendDm(friendId) {
    state.view = { mode: "dm", serverId: null, channelId: null, friendId };
    emptyStateView.hidden = true;
    chatView.hidden = false;
    renderServerRail();
    renderDrawer();
    renderStageHeader();

    try {
      const data = await api(`/api/friends/dm/${friendId}`);
      state.messages = data.messages || [];
      renderMessages();
      messageInput.focus();
    } catch (err) {
      showToast(err.message);
    }
  }

  // =========================================================================
  // Modals — Add Friend
  // =========================================================================
  function openAddFriendModal() {
    document.getElementById("friendModalAlert").classList.remove("visible");
    document.getElementById("friendModalSuccess").classList.remove("visible");
    document.getElementById("friendUsernameInput").value = "";
    openModal(addFriendModal);
  }

  document.getElementById("addFriendForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById("friendModalAlert");
    const alertText = document.getElementById("friendModalAlertText");
    const okEl = document.getElementById("friendModalSuccess");
    const okText = document.getElementById("friendModalSuccessText");
    const btn = document.getElementById("sendFriendReqBtn");
    alertEl.classList.remove("visible");
    okEl.classList.remove("visible");
    btn.disabled = true;

    try {
      const username = document.getElementById("friendUsernameInput").value.trim();
      const data = await api("/api/friends/request", {
        method: "POST",
        body: JSON.stringify({ username }),
      });
      okText.textContent = data.message || "Friend request sent!";
      okEl.classList.add("visible");
      document.getElementById("friendUsernameInput").value = "";
      await refreshFriends();
    } catch (err) {
      alertText.textContent = err.message;
      alertEl.classList.add("visible");
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================================
  // Modals — Create / Join Server
  // =========================================================================
  const tabCreateServer = document.getElementById("tabCreateServer");
  const tabJoinServer = document.getElementById("tabJoinServer");
  const createServerForm = document.getElementById("createServerForm");
  const joinServerForm = document.getElementById("joinServerForm");
  const serverIconPreview = document.getElementById("serverIconPreview");
  const serverIconFile = document.getElementById("serverIconFile");
  const removeServerIconBtn = document.getElementById("removeServerIconBtn");
  const serverNameInput = document.getElementById("serverNameInput");
  const serverInviteSlugInput = document.getElementById("serverInviteSlugInput");
  const inviteSlugPreview = document.getElementById("inviteSlugPreview");

  function updateInviteSlugPreview() {
    const custom = slugify(serverInviteSlugInput.value);
    const fromName = slugify(serverNameInput.value) || "your-server";
    const activeSlug = custom || fromName;
    inviteSlugPreview.textContent = `Invite link: ${window.location.host}/invite/${activeSlug}`;
  }

  function updateServerIconPreview() {
    if (state.serverIconDataUrl) {
      serverIconPreview.innerHTML = "";
      const img = document.createElement("img");
      img.src = state.serverIconDataUrl;
      img.alt = "Server icon preview";
      serverIconPreview.appendChild(img);
      removeServerIconBtn.style.display = "inline-flex";
    } else {
      const name = serverNameInput.value.trim() || "S";
      serverIconPreview.textContent = name.slice(0, 2).toUpperCase();
      serverIconPreview.style.background = SEED_COLORS[state.serverIconSeed] || SEED_COLORS.sage;
      removeServerIconBtn.style.display = "none";
    }
  }

  function setServerModalTab(tab) {
    const isCreate = tab === "create";
    tabCreateServer.setAttribute("aria-selected", String(isCreate));
    tabJoinServer.setAttribute("aria-selected", String(!isCreate));
    createServerForm.hidden = !isCreate;
    joinServerForm.hidden = isCreate;
    document.getElementById("serverModalTitle").textContent = isCreate ? "Create a server" : "Join a server";
    document.getElementById("serverModalAlert").classList.remove("visible");
  }

  function openServerModal() {
    state.serverIconDataUrl = "";
    state.serverIconSeed = "sage";
    serverNameInput.value = "";
    serverInviteSlugInput.value = "";
    document.getElementById("serverDescInput").value = "";
    document.getElementById("serverFirstChannelInput").value = "general";
    document.getElementById("inviteCodeInput").value = "";
    serverIconFile.value = "";
    setServerModalTab("create");
    updateServerIconPreview();
    updateInviteSlugPreview();
    openModal(serverModal);
  }

  tabCreateServer.addEventListener("click", () => setServerModalTab("create"));
  tabJoinServer.addEventListener("click", () => setServerModalTab("join"));
  serverNameInput.addEventListener("input", () => {
    updateServerIconPreview();
    updateInviteSlugPreview();
  });
  serverInviteSlugInput.addEventListener("input", updateInviteSlugPreview);

  document.getElementById("uploadServerIconBtn").addEventListener("click", () => serverIconFile.click());
  removeServerIconBtn.addEventListener("click", () => {
    state.serverIconDataUrl = "";
    serverIconFile.value = "";
    updateServerIconPreview();
  });

  serverIconFile.addEventListener("change", async () => {
    const file = serverIconFile.files?.[0];
    if (!file) return;
    try {
      state.serverIconDataUrl = await resizeSquareImage(file, 256);
      updateServerIconPreview();
    } catch (err) {
      document.getElementById("serverModalAlertText").textContent = err.message;
      document.getElementById("serverModalAlert").classList.add("visible");
    }
  });

  document.querySelectorAll("[data-server-seed]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.serverIconSeed = btn.dataset.serverSeed || "sage";
      state.serverIconDataUrl = "";
      serverIconFile.value = "";
      document.querySelectorAll("[data-server-seed]").forEach((el) => {
        el.setAttribute("aria-pressed", String(el === btn));
      });
      updateServerIconPreview();
    });
  });

  createServerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById("serverModalAlert");
    const alertText = document.getElementById("serverModalAlertText");
    const btn = document.getElementById("createServerSubmitBtn");
    alertEl.classList.remove("visible");
    btn.disabled = true;

    try {
      const data = await api("/api/servers", {
        method: "POST",
        body: JSON.stringify({
          name: serverNameInput.value.trim(),
          inviteSlug: serverInviteSlugInput.value.trim(),
          description: document.getElementById("serverDescInput").value.trim(),
          initialChannel: document.getElementById("serverFirstChannelInput").value.trim() || "general",
          iconUrl: state.serverIconDataUrl,
          iconSeed: state.serverIconSeed,
        }),
      });
      closeAllModals();
      await refreshServers();
      await selectServer(data.server.id);
      showToast(`Created ${data.server.name}!`);
    } catch (err) {
      alertText.textContent = err.message;
      alertEl.classList.add("visible");
    } finally {
      btn.disabled = false;
    }
  });

  joinServerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById("serverModalAlert");
    const alertText = document.getElementById("serverModalAlertText");
    const btn = document.getElementById("joinServerSubmitBtn");
    alertEl.classList.remove("visible");
    btn.disabled = true;

    try {
      const data = await api("/api/servers/join", {
        method: "POST",
        body: JSON.stringify({
          inviteCode: document.getElementById("inviteCodeInput").value.trim(),
        }),
      });
      closeAllModals();
      await refreshServers();
      await selectServer(data.serverId);
      showToast(`Joined ${data.name}!`);
    } catch (err) {
      alertText.textContent = err.message;
      alertEl.classList.add("visible");
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================================
  // Modals — Server Settings (Name, Description, Icon, Banner)
  // =========================================================================
  const settingsBannerPreview = document.getElementById("settingsBannerPreview");
  const settingsBannerFile = document.getElementById("settingsBannerFile");
  const removeBannerBtn = document.getElementById("removeBannerBtn");
  const settingsIconPreview = document.getElementById("settingsIconPreview");
  const settingsIconFile = document.getElementById("settingsIconFile");
  const removeSettingsIconBtn = document.getElementById("removeSettingsIconBtn");
  const settingsNameInput = document.getElementById("settingsNameInput");
  const settingsDescInput = document.getElementById("settingsDescInput");
  const settingsInviteUrl = document.getElementById("settingsInviteUrl");

  function updateSettingsPreviews() {
    if (state.settingsBannerDataUrl) {
      settingsBannerPreview.style.backgroundImage = `url("${state.settingsBannerDataUrl}")`;
      settingsBannerPreview.innerHTML = "";
      removeBannerBtn.hidden = false;
    } else {
      settingsBannerPreview.style.backgroundImage = "";
      settingsBannerPreview.innerHTML = '<span class="banner-placeholder-text">Material You Theme (default)</span>';
      removeBannerBtn.hidden = true;
    }

    if (state.settingsIconDataUrl) {
      settingsIconPreview.innerHTML = "";
      const img = document.createElement("img");
      img.src = state.settingsIconDataUrl;
      img.alt = "Server picture";
      settingsIconPreview.appendChild(img);
      removeSettingsIconBtn.hidden = false;
    } else {
      const name = settingsNameInput.value.trim() || "S";
      settingsIconPreview.textContent = name.slice(0, 2).toUpperCase();
      settingsIconPreview.style.background = SEED_COLORS[state.settingsIconSeed] || SEED_COLORS.sage;
      removeSettingsIconBtn.hidden = true;
    }

    document.querySelectorAll("[data-settings-seed]").forEach((el) => {
      el.setAttribute("aria-pressed", String(el.dataset.settingsSeed === state.settingsIconSeed));
    });
  }

  function openServerSettingsModal(server) {
    document.getElementById("settingsModalAlert").classList.remove("visible");
    state.settingsIconDataUrl = server.iconUrl || "";
    state.settingsIconSeed = server.iconSeed || "sage";
    state.settingsBannerDataUrl = server.bannerUrl || "";
    settingsNameInput.value = server.name || "";
    settingsDescInput.value = server.description || "";
    settingsInviteUrl.textContent = getInviteUrl(server);
    settingsBannerFile.value = "";
    settingsIconFile.value = "";
    updateSettingsPreviews();
    openModal(serverSettingsModal);
  }

  settingsNameInput.addEventListener("input", updateSettingsPreviews);
  document.getElementById("uploadBannerBtn").addEventListener("click", () => settingsBannerFile.click());
  removeBannerBtn.addEventListener("click", () => {
    state.settingsBannerDataUrl = "";
    settingsBannerFile.value = "";
    updateSettingsPreviews();
  });

  settingsBannerFile.addEventListener("change", async () => {
    const file = settingsBannerFile.files?.[0];
    if (!file) return;
    try {
      state.settingsBannerDataUrl = await resizeBannerImage(file, 960, 360);
      updateSettingsPreviews();
    } catch (err) {
      document.getElementById("settingsModalAlertText").textContent = err.message;
      document.getElementById("settingsModalAlert").classList.add("visible");
    }
  });

  document.getElementById("uploadSettingsIconBtn").addEventListener("click", () => settingsIconFile.click());
  removeSettingsIconBtn.addEventListener("click", () => {
    state.settingsIconDataUrl = "";
    settingsIconFile.value = "";
    updateSettingsPreviews();
  });

  settingsIconFile.addEventListener("change", async () => {
    const file = settingsIconFile.files?.[0];
    if (!file) return;
    try {
      state.settingsIconDataUrl = await resizeSquareImage(file, 256);
      updateSettingsPreviews();
    } catch (err) {
      document.getElementById("settingsModalAlertText").textContent = err.message;
      document.getElementById("settingsModalAlert").classList.add("visible");
    }
  });

  document.querySelectorAll("[data-settings-seed]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settingsIconSeed = btn.dataset.settingsSeed || "sage";
      state.settingsIconDataUrl = "";
      settingsIconFile.value = "";
      updateSettingsPreviews();
    });
  });

  document.getElementById("settingsCopyInviteBtn").addEventListener("click", async () => {
    const url = settingsInviteUrl.textContent;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Invite link copied!");
    } catch {
      showToast(url);
    }
  });

  document.getElementById("serverSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.view.mode !== "server" || !state.view.serverId) return;

    const alertEl = document.getElementById("settingsModalAlert");
    const alertText = document.getElementById("settingsModalAlertText");
    const btn = document.getElementById("saveSettingsBtn");
    alertEl.classList.remove("visible");
    btn.disabled = true;

    try {
      await api(`/api/servers/${state.view.serverId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: settingsNameInput.value.trim(),
          description: settingsDescInput.value.trim(),
          iconUrl: state.settingsIconDataUrl,
          iconSeed: state.settingsIconSeed,
          bannerUrl: state.settingsBannerDataUrl,
        }),
      });
      closeAllModals();
      await refreshServers();
      showToast("Server settings saved!");
    } catch (err) {
      alertText.textContent = err.message;
      alertEl.classList.add("visible");
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================================
  // Modals — Create Channel
  // =========================================================================
  function openCreateChannelModal() {
    document.getElementById("channelModalAlert").classList.remove("visible");
    document.getElementById("channelNameInput").value = "";
    document.getElementById("channelTopicInput").value = "";
    openModal(channelModal);
  }

  document.getElementById("createChannelForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.view.mode !== "server" || !state.view.serverId) return;

    const alertEl = document.getElementById("channelModalAlert");
    const alertText = document.getElementById("channelModalAlertText");
    const btn = document.getElementById("createChannelSubmitBtn");
    alertEl.classList.remove("visible");
    btn.disabled = true;

    try {
      const type = document.querySelector('input[name="channelType"]:checked')?.value || "text";
      const data = await api(`/api/servers/${state.view.serverId}/channels`, {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("channelNameInput").value.trim(),
          topic: document.getElementById("channelTopicInput").value.trim(),
          type,
        }),
      });
      closeAllModals();
      await refreshServers();
      await selectChannel(state.view.serverId, data.channel.id);
      showToast(`Created #${data.channel.name}`);
    } catch (err) {
      alertText.textContent = err.message;
      alertEl.classList.add("visible");
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================================
  // Sending Messages
  // =========================================================================
  messageForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const content = messageInput.value.trim();
    if (!content) return;

    const sendBtn = document.getElementById("sendMsgBtn");
    sendBtn.disabled = true;
    messageInput.value = "";

    try {
      if (state.view.mode === "server" && state.view.channelId) {
        await api(`/api/channels/${state.view.channelId}/messages`, {
          method: "POST",
          body: JSON.stringify({ content }),
        });
      } else if (state.view.mode === "dm" && state.view.friendId) {
        await api(`/api/friends/dm/${state.view.friendId}`, {
          method: "POST",
          body: JSON.stringify({ content }),
        });
      }
    } catch (err) {
      messageInput.value = content;
      showToast(err.message);
    } finally {
      sendBtn.disabled = false;
      messageInput.focus();
    }
  });

  // =========================================================================
  // Real-Time WebSocket Client
  // =========================================================================
  function connectWebSocket() {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    state.ws = ws;

    ws.addEventListener("message", async (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (data.type === "channel_message" && data.message) {
        if (state.view.mode === "server" && state.view.channelId === data.message.channelId) {
          if (!state.messages.some((m) => m.id === data.message.id)) {
            state.messages.push(data.message);
            messagesFeed.appendChild(createMessageNode(data.message));
            messagesFeed.scrollTop = messagesFeed.scrollHeight;
          }
        }
      }

      if (data.type === "dm_message" && data.message) {
        const m = data.message;
        const otherId = m.senderId === state.me?.id ? m.recipientId : m.senderId;
        if (state.view.mode === "dm" && state.view.friendId === otherId) {
          if (!state.messages.some((x) => x.id === m.id)) {
            state.messages.push(m);
            messagesFeed.appendChild(createMessageNode(m));
            messagesFeed.scrollTop = messagesFeed.scrollHeight;
          }
        } else if (m.senderId !== state.me?.id) {
          showToast(`New message from @${m.author.username}`);
        }
      }

      if (data.type === "friends_updated") {
        await refreshFriends();
      }

      if (data.type === "notifications_updated") {
        await refreshNotifications();
      }

      if (data.type === "channel_created" || data.type === "channel_deleted" || data.type === "servers_updated") {
        await refreshServers();
        if (data.type === "channel_deleted" && state.view.channelId === data.channelId) {
          await selectServer(data.serverId);
        }
      }
    });

    ws.addEventListener("close", () => {
      setTimeout(connectWebSocket, 3000);
    });
  }

  // =========================================================================
  // Wire Static Controls & Boot
  // =========================================================================
  homeRailBtn.addEventListener("click", selectHome);
  openCreateServerBtn.addEventListener("click", openServerModal);
  document.getElementById("lonelyAddFriendBtn").addEventListener("click", openAddFriendModal);
  document.getElementById("lonelyCreateServerBtn").addEventListener("click", openServerModal);
  document.getElementById("mobileDrawerToggle").addEventListener("click", () => {
    wsDrawer.classList.toggle("open");
  });

  notifToggleBtn.addEventListener("click", () => {
    notifPanel.hidden = !notifPanel.hidden;
  });

  document.getElementById("closeNotifBtn").addEventListener("click", () => {
    notifPanel.hidden = true;
  });

  document.getElementById("markReadBtn").addEventListener("click", async () => {
    try {
      await api("/api/notifications/read", { method: "POST" });
      await refreshNotifications();
    } catch (err) {
      showToast(err.message);
    }
  });

  copyInviteBtn.addEventListener("click", async () => {
    const server = state.servers.find((s) => s.id === state.view.serverId);
    if (!server) return;
    const url = getInviteUrl(server);
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Copied invite link: ${url}`);
    } catch {
      showToast(url);
    }
  });

  document.getElementById("logoutBtn").addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  });

  async function boot() {
    try {
      const meData = await api("/api/auth/me");
      state.me = meData.user;

      document.getElementById("userDisplayName").textContent = state.me.displayName;
      document.getElementById("userHandle").textContent = "@" + state.me.username;
      const avatarSlot = document.getElementById("userAvatar");
      avatarSlot.replaceWith(
        buildAvatarEl(state.me.avatarUrl, state.me.avatarSeed, state.me.displayName, "msg-avatar accent")
      );

      await Promise.all([refreshServers(), refreshFriends(), refreshNotifications()]);

      const params = new URLSearchParams(window.location.search);
      const targetServerId = params.get("server");
      if (targetServerId && state.servers.some((s) => s.id === targetServerId)) {
        await selectServer(targetServerId);
      } else {
        selectHome();
      }

      connectWebSocket();
    } catch {
      window.location.href = "/login";
    }
  }

  boot();
})();
