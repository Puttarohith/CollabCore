const state = {
  snapshot: null,
  view: "dashboard",
  selectedProjectId: null,
  assistantMode: "reflect",
  taskProjectFilter: "all",
  taskStatusFilter: "all",
};

async function request(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }
  return data;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formToJson(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function projectById(projectId) {
  return state.snapshot?.projects?.find((project) => project.id === projectId) || null;
}

function activeProject() {
  if (state.selectedProjectId) {
    return projectById(state.selectedProjectId);
  }
  return state.snapshot?.projects?.[0] || null;
}

function setView(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach((section) => section.classList.remove("active"));
  document.getElementById(`${view}-view`).classList.add("active");
  document.querySelectorAll(".nav-link").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
}

function formatDate(value) {
  if (!value) return "No date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatDateTime(value) {
  if (!value) return "No date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function statusLabel(status) {
  return status.replace("-", " ");
}

function countTasks(tasks) {
  return tasks.reduce((acc, task) => {
    acc[task.status] += 1;
    return acc;
  }, { todo: 0, "in-progress": 0, review: 0, done: 0 });
}

function taskWeight(task) {
  const priorityScore = { high: 3, medium: 2, low: 1 }[task.priority] || 1;
  const statusScore = { todo: 3, "in-progress": 2, review: 1, done: 0 }[task.status] || 0;
  const urgency = task.deadline ? Math.max(0, 10 - daysUntil(task.deadline)) : 0;
  return priorityScore * 10 + statusScore * 3 + urgency;
}

function daysUntil(value) {
  if (!value) return 999;
  const target = new Date(value);
  if (Number.isNaN(target.getTime())) return 999;
  const today = new Date();
  const targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((targetMidnight - todayMidnight) / 86400000);
}

function deadlineTone(task) {
  const days = daysUntil(task.deadline);
  if (task.status === "done") return { label: "Done", tone: "done" };
  if (days < 0) return { label: `${Math.abs(days)}d overdue`, tone: "overdue" };
  if (days === 0) return { label: "Due today", tone: "soon" };
  if (days <= 2) return { label: `Due in ${days}d`, tone: "soon" };
  if (days <= 7) return { label: `Due in ${days}d`, tone: "watch" };
  return { label: task.deadline ? `Due ${formatDate(task.deadline)}` : "No deadline", tone: "normal" };
}

function healthForProject(project) {
  let score = 100;
  const reasons = [];
  const overdue = project.tasks_list.filter((task) => task.status !== "done" && daysUntil(task.deadline) < 0).length;
  const unassigned = project.tasks_list.filter((task) => task.status !== "done" && !task.assignee).length;
  const noMembers = project.members.length === 0;
  const noMeetings = project.meetings_list.length === 0;
  if (overdue) {
    score -= overdue * 12;
    reasons.push(`${overdue} overdue task${overdue > 1 ? "s" : ""}`);
  }
  if (unassigned) {
    score -= Math.min(20, unassigned * 6);
    reasons.push(`${unassigned} unassigned task${unassigned > 1 ? "s" : ""}`);
  }
  if (noMembers) {
    score -= 12;
    reasons.push("no team members yet");
  }
  if (noMeetings) {
    score -= 8;
    reasons.push("no meeting history yet");
  }
  if (project.progress >= 70) {
    score += 6;
  }
  score = Math.max(15, Math.min(100, score));
  const label = score >= 85 ? "Steady" : score >= 65 ? "Watch" : "At risk";
  return { score, label, reasons: reasons.length ? reasons : ["healthy balance across tasks and team"] };
}

function buildActivity(project) {
  const entries = [];
  project.members.forEach((member) => {
    entries.push({ kind: "member", title: `${member.name} joined as ${member.role}`, at: member.created_at, meta: member.skills || member.capacity });
  });
  project.tasks_list.forEach((task) => {
    entries.push({ kind: "task", title: `${task.title} is ${statusLabel(task.status)}`, at: task.completed_at || task.created_at, meta: task.assignee || "Unassigned" });
  });
  project.meetings_list.forEach((meeting) => {
    entries.push({ kind: "meeting", title: meeting.title, at: meeting.created_at, meta: meeting.attendees || "Meeting logged" });
  });
  project.decisions_list.forEach((decision) => {
    entries.push({ kind: "decision", title: decision.title, at: decision.created_at, meta: decision.owner || "No owner" });
  });
  return entries.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 6);
}

function nextAction(project) {
  const overdue = project.tasks_list.filter((task) => task.status !== "done" && daysUntil(task.deadline) < 0);
  if (overdue.length) {
    return `Resolve overdue task '${overdue.sort((a, b) => taskWeight(b) - taskWeight(a))[0].title}' first.`;
  }
  const unassigned = project.tasks_list.find((task) => task.status !== "done" && !task.assignee);
  if (unassigned) {
    return `Assign an owner to '${unassigned.title}' before the next standup.`;
  }
  if (!project.members.length) {
    return "Add team members so tasks and meetings have clear owners.";
  }
  if (!project.meetings_list.length) {
    return "Log a kickoff meeting so the assistant has project context to reflect on.";
  }
  const reviewTask = project.tasks_list.find((task) => task.status === "review");
  if (reviewTask) {
    return `Review '${reviewTask.title}' so it does not block progress.`;
  }
  return "Project looks stable. Use AI Insights to review decisions and risks.";
}

function focusTasks(tasks) {
  return tasks
    .filter((task) => task.status !== "done")
    .sort((a, b) => taskWeight(b) - taskWeight(a))
    .slice(0, 4);
}

function recentDecisions(project) {
  return [...project.decisions_list].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 3);
}

function statCard(label, value, tone) {
  return `
    <article class="stat-card ${tone}">
      <span>${label}</span>
      <strong>${value}</strong>
    </article>
  `;
}

function miniStat(value, label) {
  return `
    <article class="mini-stat">
      <strong>${value}</strong>
      <span>${label}</span>
    </article>
  `;
}

function emptyState(title, body) {
  return `<div class="empty-state"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p></div>`;
}

function render() {
  renderDashboard();
  renderProjectView();
  renderTasksView();
  renderMeetingsView();
  renderAssistantView();
  document.getElementById("memory-status-copy").textContent = state.snapshot.hindsight.message;
  if (!document.getElementById(`${state.view}-view`)?.classList.contains("active")) setView(state.view);
}

function renderDashboard() {
  const projects = state.snapshot.projects;
  const totalProjects = projects.length;
  const totalActiveTasks = projects.reduce((sum, project) => sum + project.counts.active_tasks, 0);
  const totalMembers = projects.reduce((sum, project) => sum + project.counts.team_members, 0);
  const totalOverdue = projects.reduce((sum, project) => sum + project.counts.overdue, 0);
  const focused = focusTasks(state.snapshot.tasks).map((task) => ({ ...task, project: projectById(task.project_id) }));
  const recent = projects.flatMap((project) => buildActivity(project).map((item) => ({ ...item, project: project.name })))
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 5);

  document.getElementById("dashboard-view").innerHTML = `
    <div class="page-head">
      <div>
        <h2>Dashboard</h2>
        <p>Manage your team projects with memory, focus, and project history</p>
      </div>
      <div class="head-actions">
        <button class="ghost-btn" id="seed-demo">Load Demo</button>
        <button class="primary-btn" id="open-project-modal">+ New Project</button>
      </div>
    </div>

    <section class="stats-grid">
      ${statCard("PROJECTS", totalProjects, "violet")}
      ${statCard("ACTIVE TASKS", totalActiveTasks, "teal")}
      ${statCard("TEAM MEMBERS", totalMembers, "blue")}
      ${statCard("OVERDUE", totalOverdue, "rose")}
    </section>

    <section class="feature-grid">
      <article class="feature-panel">
        <div class="panel-head"><h3>Focus Queue</h3><span>Top priorities</span></div>
        <div class="stack-list">
          ${focused.length ? focused.map((task) => {
            const badge = deadlineTone(task);
            return `
              <div class="focus-item">
                <div>
                  <strong>${escapeHtml(task.title)}</strong>
                  <p>${escapeHtml(task.project?.name || "Unknown project")} - ${escapeHtml(task.assignee || "Unassigned")}</p>
                </div>
                <span class="tone-badge ${badge.tone}">${escapeHtml(badge.label)}</span>
              </div>
            `;
          }).join("") : `<p class="muted-copy">No active tasks yet.</p>`}
        </div>
      </article>

      <article class="feature-panel">
        <div class="panel-head"><h3>Recent Activity</h3><span>Latest changes</span></div>
        <div class="timeline-list">
          ${recent.length ? recent.map((item) => `
            <div class="timeline-item">
              <span class="timeline-dot ${escapeHtml(item.kind)}"></span>
              <div>
                <strong>${escapeHtml(item.title)}</strong>
                <p>${escapeHtml(item.project)} - ${escapeHtml(item.meta)} - ${escapeHtml(formatDateTime(item.at))}</p>
              </div>
            </div>
          `).join("") : `<p class="muted-copy">No project activity yet.</p>`}
        </div>
      </article>
    </section>

    <section class="section-block">
      <h3>Your Projects</h3>
      ${projects.length ? `<div class="project-grid">${projects.map(renderProjectCard).join("")}</div>` : emptyState("No projects yet", "Create your first project to get started")}
    </section>
  `;

  document.getElementById("open-project-modal").addEventListener("click", openProjectModal);
  document.getElementById("seed-demo").addEventListener("click", async () => {
    await request("/api/demo/seed", { method: "POST", body: "{}" });
    await refresh();
  });
  document.querySelectorAll("[data-project-open]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedProjectId = button.dataset.projectOpen;
      setView("project");
      renderProjectView();
    });
  });
}

function renderProjectCard(project) {
  const health = healthForProject(project);
  return `
    <button class="project-card" data-project-open="${project.id}">
      <div class="project-icon" style="--project-color:${escapeHtml(project.color)}"></div>
      <strong>${escapeHtml(project.name)}</strong>
      <p>${escapeHtml(project.description || project.goal || "No project description yet")}</p>
      <div class="project-chip-row">
        <span class="tag ${escapeHtml(project.status)}">${escapeHtml(project.status)}</span>
        <span class="health-chip">Health ${health.score}</span>
      </div>
      <div class="project-meta">
        <span>${project.tasks_list.filter((task) => task.status === "done").length}/${project.counts.tasks} tasks</span>
        <span>${project.progress}%</span>
      </div>
      <div class="progress-bar"><span style="width:${project.progress}%"></span></div>
    </button>
  `;
}

function renderProjectView() {
  const project = activeProject();
  const root = document.getElementById("project-view");
  if (!project) {
    root.innerHTML = emptyState("No project selected", "Create a project first and it will appear here.");
    return;
  }

  const counts = countTasks(project.tasks_list);
  const health = healthForProject(project);
  const activity = buildActivity(project);
  const decisions = recentDecisions(project);
  root.innerHTML = `
    <div class="page-head compact">
      <div>
        <button class="text-btn" id="back-dashboard"><- Back to Dashboard</button>
        <h2>${escapeHtml(project.name)}</h2>
        <p>${escapeHtml(project.description || project.goal || "No description")}</p>
        <div class="sub-meta">Goal: ${escapeHtml(project.goal || "Not set")} - Memory bank: ${escapeHtml(project.bank_id)}</div>
      </div>
      <div class="head-actions">
        <button class="ghost-btn" id="open-ai-insights">AI Insights</button>
      </div>
    </div>

    <section class="hero-panel">
      <div class="hero-copy-block">
        <h4>Overall Progress</h4>
        <div class="progress-bar large"><span style="width:${project.progress}%"></span></div>
        <p>${project.tasks_list.filter((task) => task.status === "done").length}/${project.tasks_list.length} tasks done</p>
      </div>
      <div class="health-panel">
        <span class="eyebrow">Project Health</span>
        <strong>${health.score}</strong>
        <p>${escapeHtml(health.label)} - ${escapeHtml(health.reasons.join(", "))}</p>
      </div>
    </section>

    <section class="feature-grid section-gap">
      <article class="feature-panel">
        <div class="panel-head"><h3>Next Best Action</h3><span>Suggested</span></div>
        <p class="lead-copy">${escapeHtml(nextAction(project))}</p>
      </article>
      <article class="feature-panel">
        <div class="panel-head"><h3>Decision Digest</h3><span>Latest decisions</span></div>
        <div class="stack-list">
          ${decisions.length ? decisions.map((decision) => `
            <div class="digest-item">
              <strong>${escapeHtml(decision.title)}</strong>
              <p>${escapeHtml(decision.summary)}</p>
            </div>
          `).join("") : `<p class="muted-copy">No decisions recorded yet.</p>`}
        </div>
      </article>
    </section>

    <section class="split-head section-gap">
      <h3>Team Members</h3>
      <button class="primary-btn" id="open-member-modal">+ Add Member</button>
    </section>
    <div class="info-grid">
      ${project.members.length ? project.members.map((member) => `
        <article class="info-card member-card">
          <strong>${escapeHtml(member.name)}</strong>
          <p>${escapeHtml(member.role)}</p>
          <span>${escapeHtml(member.email || member.capacity)}</span>
          <small>${escapeHtml(member.skills || "Skills coming soon")}</small>
        </article>
      `).join("") : `<p class="muted-copy">No team members yet.</p>`}
    </div>

    <section class="split-head section-gap">
      <h3>Tasks Overview</h3>
      <button class="text-btn" id="open-tasks-view">View all -></button>
    </section>
    <div class="stats-grid small">
      ${miniStat(counts.todo, "To Do")}
      ${miniStat(counts["in-progress"], "In Progress")}
      ${miniStat(counts.review, "Review")}
      ${miniStat(counts.done, "Done")}
    </div>

    <section class="section-gap">
      <div class="panel-head"><h3>Activity Timeline</h3><span>Project changes</span></div>
      <div class="feature-panel timeline-panel">
        ${activity.length ? activity.map((item) => `
          <div class="timeline-item">
            <span class="timeline-dot ${escapeHtml(item.kind)}"></span>
            <div>
              <strong>${escapeHtml(item.title)}</strong>
              <p>${escapeHtml(item.meta)} - ${escapeHtml(formatDateTime(item.at))}</p>
            </div>
          </div>
        `).join("") : `<p class="muted-copy">No timeline items yet.</p>`}
      </div>
    </section>
  `;

  document.getElementById("back-dashboard").addEventListener("click", () => setView("dashboard"));
  document.getElementById("open-member-modal").addEventListener("click", () => openMemberModal(project.id));
  document.getElementById("open-tasks-view").addEventListener("click", () => {
    state.taskProjectFilter = project.id;
    setView("tasks");
    renderTasksView();
  });
  document.getElementById("open-ai-insights").addEventListener("click", () => {
    state.selectedProjectId = project.id;
    setView("assistant");
    renderAssistantView();
  });
}

function renderTasksView() {
  const root = document.getElementById("tasks-view");
  const projects = state.snapshot.projects;
  const allTasks = state.snapshot.tasks;
  const filtered = allTasks.filter((task) => {
    const projectMatch = state.taskProjectFilter === "all" || task.project_id === state.taskProjectFilter;
    const statusMatch = state.taskStatusFilter === "all" || task.status === state.taskStatusFilter;
    return projectMatch && statusMatch;
  });
  const grouped = {
    todo: filtered.filter((task) => task.status === "todo"),
    "in-progress": filtered.filter((task) => task.status === "in-progress"),
    review: filtered.filter((task) => task.status === "review"),
    done: filtered.filter((task) => task.status === "done"),
  };
  const focused = focusTasks(filtered);

  root.innerHTML = `
    <div class="page-head">
      <div>
        <h2>Tasks</h2>
        <p>${filtered.length} total tasks</p>
      </div>
      <div class="head-actions">
        <button class="ghost-btn">AI Prioritize</button>
        <button class="primary-btn" id="open-task-modal">+ New Task</button>
      </div>
    </div>

    <div class="filters-row">
      <select id="task-project-filter">
        <option value="all">All Projects</option>
        ${projects.map((project) => `<option value="${project.id}" ${project.id === state.taskProjectFilter ? "selected" : ""}>${escapeHtml(project.name)}</option>`).join("")}
      </select>
      <select id="task-status-filter">
        <option value="all">All Statuses</option>
        <option value="todo" ${state.taskStatusFilter === "todo" ? "selected" : ""}>To Do</option>
        <option value="in-progress" ${state.taskStatusFilter === "in-progress" ? "selected" : ""}>In Progress</option>
        <option value="review" ${state.taskStatusFilter === "review" ? "selected" : ""}>Review</option>
        <option value="done" ${state.taskStatusFilter === "done" ? "selected" : ""}>Done</option>
      </select>
    </div>

    <section class="feature-panel compact-panel section-gap-sm">
      <div class="panel-head"><h3>Priority Lane</h3><span>Most urgent work</span></div>
      <div class="stack-list">
        ${focused.length ? focused.map((task) => {
          const badge = deadlineTone(task);
          return `<div class="focus-item"><div><strong>${escapeHtml(task.title)}</strong><p>${escapeHtml(task.assignee || "Unassigned")} - ${escapeHtml(task.priority)}</p></div><span class="tone-badge ${badge.tone}">${escapeHtml(badge.label)}</span></div>`;
        }).join("") : `<p class="muted-copy">No active tasks in this filter.</p>`}
      </div>
    </section>

    <div class="kanban-grid section-gap-sm">
      ${renderTaskColumn("TO DO", grouped.todo)}
      ${renderTaskColumn("IN PROGRESS", grouped["in-progress"])}
      ${renderTaskColumn("REVIEW", grouped.review)}
      ${renderTaskColumn("DONE", grouped.done)}
    </div>
  `;

  document.getElementById("open-task-modal").addEventListener("click", openTaskModal);
  document.getElementById("task-project-filter").addEventListener("change", (event) => {
    state.taskProjectFilter = event.target.value;
    renderTasksView();
  });
  document.getElementById("task-status-filter").addEventListener("change", (event) => {
    state.taskStatusFilter = event.target.value;
    renderTasksView();
  });
  document.querySelectorAll(".task-status-select").forEach((select) => {
    select.addEventListener("change", async () => {
      await request(`/api/tasks/${select.dataset.taskId}/status`, { method: "POST", body: JSON.stringify({ status: select.value }) });
      await refresh();
      renderTasksView();
    });
  });
}

function renderTaskColumn(label, tasks) {
  return `
    <section class="kanban-column">
      <div class="column-head">
        <h4>${label}</h4>
        <span>${tasks.length}</span>
      </div>
      <div class="column-stack">
        ${tasks.length ? tasks.map((task) => {
          const badge = deadlineTone(task);
          return `
            <article class="task-card">
              <div class="task-card-top">
                <strong>${escapeHtml(task.title)}</strong>
                <span class="tone-badge ${badge.tone}">${escapeHtml(badge.label)}</span>
              </div>
              <p>${escapeHtml(task.description || "No description")}</p>
              <div class="task-meta-line">
                <span>${escapeHtml(task.assignee || "Unassigned")}</span>
                <span>${escapeHtml(task.priority)}</span>
              </div>
              <div class="task-meta-line">
                <span>${escapeHtml(formatDate(task.deadline))}</span>
                <select class="task-status-select" data-task-id="${task.id}">
                  ${["todo", "in-progress", "review", "done"].map((status) => `<option value="${status}" ${task.status === status ? "selected" : ""}>${statusLabel(status)}</option>`).join("")}
                </select>
              </div>
            </article>
          `;
        }).join("") : `<div class="task-card empty-card">No tasks</div>`}
      </div>
    </section>
  `;
}

function renderMeetingsView() {
  const meetings = [...state.snapshot.meetings].reverse();
  document.getElementById("meetings-view").innerHTML = `
    <div class="page-head">
      <div>
        <h2>Meetings</h2>
        <p>Meeting summaries, attendees, and retained project context</p>
      </div>
      <div class="head-actions">
        <button class="primary-btn" id="open-meeting-modal">+ Log Meeting</button>
      </div>
    </div>

    <section class="meeting-list">
      ${meetings.length ? meetings.map((meeting) => {
        const project = projectById(meeting.project_id);
        const attendeeCount = meeting.attendees ? meeting.attendees.split(",").filter(Boolean).length : 0;
        return `
          <article class="meeting-card">
            <div class="meeting-head">
              <div>
                <strong>${escapeHtml(meeting.title)}</strong>
                <p>${escapeHtml(project?.name || "Unknown project")} - ${attendeeCount ? `${attendeeCount} attendees` : "Attendees not listed"}</p>
              </div>
              <span>${escapeHtml(formatDate(meeting.scheduled_for || meeting.created_at))}</span>
            </div>
            <p>${escapeHtml(meeting.summary)}</p>
          </article>
        `;
      }).join("") : emptyState("No meetings yet", "Log your first meeting to capture AI summaries.")}
    </section>
  `;
  document.getElementById("open-meeting-modal").addEventListener("click", openMeetingModal);
}

function renderAssistantView() {
  const project = activeProject();
  document.getElementById("assistant-view").innerHTML = `
    <div class="assistant-shell">
      <div class="assistant-topbar">
        <div>
          <h2>AI Project Manager</h2>
          <p>Powered by Hindsight memory</p>
        </div>
        <div class="assistant-controls">
          <select id="assistant-project-select">
            ${(state.snapshot.projects || []).map((item) => `<option value="${item.id}" ${project?.id === item.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}
          </select>
          <div class="mode-toggle">
            <button class="mode-btn ${state.assistantMode === "reflect" ? "active" : ""}" data-mode="reflect">Reflect</button>
            <button class="mode-btn ${state.assistantMode === "recall" ? "active" : ""}" data-mode="recall">Recall</button>
          </div>
        </div>
      </div>

      <div class="stats-grid small assistant-mini-grid">
        ${project ? miniStat(project.decisions_list.length, "Decisions") : ""}
        ${project ? miniStat(project.meetings_list.length, "Meetings") : ""}
        ${project ? miniStat(project.counts.team_members, "Members") : ""}
        ${project ? miniStat(project.counts.active_tasks, "Open Tasks") : ""}
      </div>

      <div class="assistant-message" id="assistant-output">
        <div class="assistant-avatar">AI</div>
        <div class="assistant-bubble">
          <p>Hi! I'm your AI Project Manager powered by Hindsight memory.</p>
          <p>I remember your team's decisions, roles, task progress, and meeting outcomes so I can give context-aware answers.</p>
          <p>Select a project and ask for project details.</p>
        </div>
      </div>

      <div class="chip-row">
        ${[
          "Recent decisions made",
          "Current task ownership",
          "Upcoming deadlines",
          "Summarize the project status",
          "Current blockers",
        ].map((chip) => `<button class="chip-btn" data-chip="${escapeHtml(chip)}">${escapeHtml(chip)}</button>`).join("")}
      </div>

      <form id="assistant-form" class="assistant-form">
        <textarea name="query" placeholder="Ask about your project, team, tasks, or decisions" required></textarea>
        <button class="primary-btn send-btn" type="submit">Send</button>
      </form>
    </div>
  `;

  document.querySelectorAll(".mode-btn").forEach((button) => {
    button.addEventListener("click", () => {
      state.assistantMode = button.dataset.mode;
      renderAssistantView();
    });
  });
  document.getElementById("assistant-project-select").addEventListener("change", (event) => {
    state.selectedProjectId = event.target.value;
    renderAssistantView();
  });
  document.querySelectorAll(".chip-btn").forEach((button) => {
    button.addEventListener("click", async () => submitAssistantQuery(button.dataset.chip));
  });
  document.getElementById("assistant-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitAssistantQuery(formToJson(event.target).query);
    event.target.reset();
  });
}

async function submitAssistantQuery(query) {
  const project = activeProject();
  if (!project) return;
  const data = await request("/api/assistant", {
    method: "POST",
    body: JSON.stringify({ project_id: project.id, query, mode: state.assistantMode }),
  });
  document.getElementById("assistant-output").innerHTML = `
    <div class="assistant-avatar">AI</div>
    <div class="assistant-bubble">
      <p><strong>${escapeHtml(state.assistantMode === "reflect" ? "Reflect" : "Recall")}</strong></p>
      <p>${escapeHtml(data.text).replaceAll("\n", "<br>")}</p>
    </div>
  `;
}

function fillProjectOptions(select, selectedValue = "") {
  select.innerHTML = state.snapshot.projects.length
    ? state.snapshot.projects.map((project) => `<option value="${project.id}" ${project.id === selectedValue ? "selected" : ""}>${escapeHtml(project.name)}</option>`).join("")
    : `<option value="">No projects available</option>`;
}

function openModal(templateId, onReady) {
  const modalLayer = document.getElementById("modal-layer");
  const template = document.getElementById(templateId);
  modalLayer.innerHTML = "";
  modalLayer.appendChild(template.content.cloneNode(true));
  modalLayer.classList.add("active");
  modalLayer.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", closeModal));
  modalLayer.addEventListener("click", (event) => {
    if (event.target === modalLayer) closeModal();
  }, { once: true });
  if (onReady) onReady(modalLayer);
}

function closeModal() {
  const modalLayer = document.getElementById("modal-layer");
  modalLayer.classList.remove("active");
  modalLayer.innerHTML = "";
}

function bindColorPicker(container) {
  const hidden = container.querySelector('input[name="color"]');
  container.querySelectorAll(".color-swatch").forEach((swatch) => {
    swatch.addEventListener("click", () => {
      hidden.value = swatch.dataset.color;
      container.querySelectorAll(".color-swatch").forEach((item) => item.classList.remove("is-selected"));
      swatch.classList.add("is-selected");
    });
  });
}

function openProjectModal() {
  openModal("project-modal-template", (modalLayer) => {
    bindColorPicker(modalLayer);
    modalLayer.querySelector("#project-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await request("/api/projects", { method: "POST", body: JSON.stringify(formToJson(event.target)) });
      closeModal();
      await refresh();
    });
  });
}

function openMemberModal(projectId) {
  openModal("member-modal-template", (modalLayer) => {
    modalLayer.querySelector('input[name="project_id"]').value = projectId;
    modalLayer.querySelector("#member-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await request("/api/team-members", { method: "POST", body: JSON.stringify(formToJson(event.target)) });
      closeModal();
      await refresh();
      renderProjectView();
    });
  });
}

function openTaskModal() {
  openModal("task-modal-template", (modalLayer) => {
    fillProjectOptions(modalLayer.querySelector('select[name="project_id"]'), state.taskProjectFilter === "all" ? activeProject()?.id : state.taskProjectFilter);
    modalLayer.querySelector("#task-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await request("/api/tasks", { method: "POST", body: JSON.stringify(formToJson(event.target)) });
      closeModal();
      await refresh();
      renderTasksView();
    });
  });
}

function openMeetingModal() {
  openModal("meeting-modal-template", (modalLayer) => {
    fillProjectOptions(modalLayer.querySelector('select[name="project_id"]'), activeProject()?.id || "");
    modalLayer.querySelector("#meeting-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await request("/api/meetings", { method: "POST", body: JSON.stringify(formToJson(event.target)) });
      closeModal();
      await refresh();
      renderMeetingsView();
    });
  });
}

async function refresh() {
  state.snapshot = await request("/api/state");
  if (!state.selectedProjectId && state.snapshot.projects.length) state.selectedProjectId = state.snapshot.projects[0].id;
  render();
}

function wireNav() {
  document.querySelectorAll(".nav-link").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
}

window.addEventListener("DOMContentLoaded", async () => {
  wireNav();
  await refresh();
});


