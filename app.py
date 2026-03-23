import json
import os
import re
import uuid
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from hindsight_client import HindsightClient, HindsightError


ROOT = Path(__file__).parent
STATIC_DIR = ROOT / "static"
DATA_FILE = ROOT / "data" / "project_state.json"

PROJECT_STATUSES = {"planning", "active", "review", "completed"}
TASK_STATUSES = {"todo", "in-progress", "review", "done"}
TASK_PRIORITIES = {"low", "medium", "high"}
CAPACITY_TYPES = {"full time", "part time", "contract"}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return cleaned or "project"


class ProjectStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if not self.path.exists():
            self._write(
                {
                    "projects": [],
                    "team_members": [],
                    "tasks": [],
                    "meetings": [],
                    "decisions": [],
                }
            )

    def _read(self) -> Dict[str, Any]:
        data = json.loads(self.path.read_text(encoding="utf-8"))
        normalized = self._normalize(data)
        if normalized != data:
            self._write(normalized)
        return normalized

    def _write(self, data: Dict[str, Any]) -> None:
        self.path.write_text(json.dumps(data, indent=2), encoding="utf-8")

    def _normalize(self, data: Dict[str, Any]) -> Dict[str, Any]:
        if "projects" in data:
            data.setdefault("team_members", [])
            data.setdefault("tasks", [])
            data.setdefault("meetings", [])
            data.setdefault("decisions", [])
            return data

        legacy_project = data.get("project", {})
        project_id = str(uuid.uuid4())
        project = {
            "id": project_id,
            "name": legacy_project.get("name", "CollabCore"),
            "description": legacy_project.get("description", ""),
            "goal": "",
            "due_date": "",
            "status": "planning",
            "color": "#4f6cf7",
            "created_at": legacy_project.get("created_at", now_iso()),
        }

        members = []
        for item in data.get("team_members", []):
            members.append(
                {
                    "id": item.get("id", str(uuid.uuid4())),
                    "project_id": project_id,
                    "name": item.get("name", ""),
                    "email": item.get("email", ""),
                    "role": item.get("role", ""),
                    "skills": item.get("skills", ""),
                    "capacity": item.get("availability", "full time") or "full time",
                    "created_at": item.get("created_at", now_iso()),
                }
            )

        tasks = []
        for item in data.get("tasks", []):
            tasks.append(
                {
                    "id": item.get("id", str(uuid.uuid4())),
                    "project_id": project_id,
                    "title": item.get("title", ""),
                    "description": item.get("description", ""),
                    "assignee": item.get("assignee", ""),
                    "priority": item.get("priority", "medium"),
                    "status": item.get("status", "todo"),
                    "deadline": item.get("deadline", ""),
                    "created_at": item.get("created_at", now_iso()),
                    "completed_at": item.get("completed_at"),
                }
            )

        meetings = []
        for item in data.get("meetings", []):
            meetings.append(
                {
                    "id": item.get("id", str(uuid.uuid4())),
                    "project_id": project_id,
                    "title": item.get("title", ""),
                    "scheduled_for": item.get("scheduled_for", ""),
                    "attendees": item.get("attendees", ""),
                    "notes": item.get("notes", ""),
                    "summary": item.get("summary", ""),
                    "created_at": item.get("created_at", now_iso()),
                }
            )

        decisions = []
        for item in data.get("decisions", []):
            decisions.append(
                {
                    "id": item.get("id", str(uuid.uuid4())),
                    "project_id": project_id,
                    "title": item.get("title", ""),
                    "summary": item.get("summary", ""),
                    "owner": item.get("owner", ""),
                    "created_at": item.get("created_at", now_iso()),
                }
            )

        return {
            "projects": [project],
            "team_members": members,
            "tasks": tasks,
            "meetings": meetings,
            "decisions": decisions,
        }

    def get_state(self) -> Dict[str, Any]:
        return self._read()

    def add_project(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        data = self._read()
        project = {
            "id": str(uuid.uuid4()),
            "name": payload["name"].strip(),
            "description": payload.get("description", "").strip(),
            "goal": payload.get("goal", "").strip(),
            "due_date": payload.get("due_date", "").strip(),
            "status": payload.get("status", "planning").strip() or "planning",
            "color": payload.get("color", "#4f6cf7").strip() or "#4f6cf7",
            "created_at": now_iso(),
        }
        data["projects"].append(project)
        self._write(data)
        return project

    def add_team_member(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        data = self._read()
        member = {
            "id": str(uuid.uuid4()),
            "project_id": payload["project_id"].strip(),
            "name": payload["name"].strip(),
            "email": payload.get("email", "").strip(),
            "role": payload["role"].strip(),
            "skills": payload.get("skills", "").strip(),
            "capacity": payload.get("capacity", "full time").strip() or "full time",
            "created_at": now_iso(),
        }
        data["team_members"].append(member)
        self._write(data)
        return member

    def add_task(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        data = self._read()
        task = {
            "id": str(uuid.uuid4()),
            "project_id": payload["project_id"].strip(),
            "title": payload["title"].strip(),
            "description": payload.get("description", "").strip(),
            "assignee": payload.get("assignee", "").strip(),
            "priority": payload.get("priority", "medium").strip() or "medium",
            "status": payload.get("status", "todo").strip() or "todo",
            "deadline": payload.get("deadline", "").strip(),
            "created_at": now_iso(),
            "completed_at": None,
        }
        if task["status"] == "done":
            task["completed_at"] = now_iso()
        data["tasks"].append(task)
        self._write(data)
        return task

    def update_task_status(self, task_id: str, status: str) -> Optional[Dict[str, Any]]:
        data = self._read()
        for task in data["tasks"]:
            if task["id"] == task_id:
                task["status"] = status
                task["completed_at"] = now_iso() if status == "done" else None
                self._write(data)
                return task
        return None

    def add_meeting(self, payload: Dict[str, Any], summary: str) -> Dict[str, Any]:
        data = self._read()
        meeting = {
            "id": str(uuid.uuid4()),
            "project_id": payload["project_id"].strip(),
            "title": payload["title"].strip(),
            "scheduled_for": payload.get("scheduled_for", "").strip(),
            "attendees": payload.get("attendees", "").strip(),
            "notes": payload["notes"].strip(),
            "summary": summary.strip(),
            "created_at": now_iso(),
        }
        data["meetings"].append(meeting)
        self._write(data)
        return meeting

    def add_decision(self, project_id: str, title: str, summary: str, owner: str = "") -> Dict[str, Any]:
        data = self._read()
        decision = {
            "id": str(uuid.uuid4()),
            "project_id": project_id,
            "title": title.strip(),
            "summary": summary.strip(),
            "owner": owner.strip(),
            "created_at": now_iso(),
        }
        data["decisions"].append(decision)
        self._write(data)
        return decision


class GroupProjectManagerService:
    def __init__(self, store: ProjectStore, hindsight: HindsightClient) -> None:
        self.store = store
        self.hindsight = hindsight

    def bank_id(self, project: Dict[str, Any]) -> str:
        configured = os.getenv("HINDSIGHT_BANK_ID", "").strip()
        if configured:
            return f"{configured}-{slugify(project['name'])}"
        return slugify(project["name"])

    def snapshot(self) -> Dict[str, Any]:
        state = self.store.get_state()
        healthy, message = self.hindsight.health()
        projects = [self._project_view(project, state) for project in state["projects"]]
        return {
            "projects": projects,
            "team_members": state["team_members"],
            "tasks": state["tasks"],
            "meetings": state["meetings"],
            "decisions": state["decisions"],
            "hindsight": {
                "healthy": healthy,
                "message": message,
                "base_url": self.hindsight.base_url,
            },
        }

    def create_project(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        status = payload.get("status", "planning").strip() or "planning"
        if status not in PROJECT_STATUSES:
            raise ValueError("Invalid project status")
        project = self.store.add_project(payload)
        self._retain(
            project,
            content=(
                f"Project created: {project['name']}. Description: {project['description'] or 'none'}. "
                f"Goal: {project['goal'] or 'none'}. Status: {project['status']}. Due date: {project['due_date'] or 'not set'}."
            ),
            context="project setup",
            tags=["project", "setup"],
        )
        return project

    def add_team_member(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        project = self._require_project(payload["project_id"])
        capacity = payload.get("capacity", "full time").strip() or "full time"
        if capacity not in CAPACITY_TYPES:
            raise ValueError("Invalid capacity")
        member = self.store.add_team_member(payload)
        self._retain(
            project,
            content=(
                f"Team member {member['name']} joined project {project['name']} as {member['role']}. "
                f"Skills: {member['skills'] or 'not specified'}. Capacity: {member['capacity']}."
            ),
            context="team roles",
            tags=["team", "roles"],
        )
        return member

    def add_task(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        project = self._require_project(payload["project_id"])
        status = payload.get("status", "todo").strip() or "todo"
        priority = payload.get("priority", "medium").strip() or "medium"
        if status not in TASK_STATUSES:
            raise ValueError("Invalid task status")
        if priority not in TASK_PRIORITIES:
            raise ValueError("Invalid task priority")
        task = self.store.add_task(payload)
        self._retain(
            project,
            content=(
                f"Task created in {project['name']}: {task['title']}. "
                f"Status: {task['status']}. Priority: {task['priority']}. "
                f"Assignee: {task['assignee'] or 'unassigned'}. Deadline: {task['deadline'] or 'not set'}."
            ),
            context="task progress",
            tags=["tasks", "progress"],
        )
        return task

    def update_task_status(self, task_id: str, status: str) -> Dict[str, Any]:
        if status not in TASK_STATUSES:
            raise ValueError("Invalid task status")
        state = self.store.get_state()
        task = next((item for item in state["tasks"] if item["id"] == task_id), None)
        if not task:
            raise KeyError("Task not found")
        updated = self.store.update_task_status(task_id, status)
        if not updated:
            raise KeyError("Task not found")
        project = self._require_project(updated["project_id"])
        self._retain(
            project,
            content=(
                f"Task updated in {project['name']}: {updated['title']} is now {updated['status']}. "
                f"Assignee: {updated['assignee'] or 'unassigned'}."
            ),
            context="task progress",
            tags=["tasks", "progress", updated["status"]],
            timestamp=updated["completed_at"] or now_iso(),
        )
        return updated

    def log_meeting(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        project = self._require_project(payload["project_id"])
        notes = payload["notes"].strip()
        attendees = payload.get("attendees", "").strip()
        self._retain(
            project,
            content=(
                f"Meeting notes for {project['name']} in '{payload['title'].strip()}'. "
                f"Attendees: {attendees or 'not listed'}. Notes: {notes}"
            ),
            context="meeting notes",
            tags=["meetings", "notes"],
        )
        summary = self._reflect_or_fallback(
            project,
            query=(
                f"Summarize the meeting '{payload['title'].strip()}' for a student project team. "
                "Return a concise summary with decisions, blockers, and next actions."
            ),
            context=f"Project snapshot:\n{self._project_context(project['id'])}\nFresh notes:\n{notes}",
            fallback=(
                "Meeting saved. Hindsight summary is unavailable right now, so this entry is stored for later recall."
            ),
        )
        meeting = self.store.add_meeting(payload, summary)
        self.store.add_decision(
            project_id=project["id"],
            title=f"Meeting outcome: {meeting['title']}",
            summary=summary,
            owner="",
        )
        return meeting

    def assistant_answer(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        project = self._require_project(payload["project_id"])
        mode = payload.get("mode", "reflect").strip() or "reflect"
        query = payload["query"].strip()
        if mode == "recall":
            try:
                result = self.hindsight.recall(bank_id=self.bank_id(project), query=query, tags=None)
                results = result.get("results", [])
                if results:
                    text = "\n".join(f"- {item.get('text', '').strip()}" for item in results[:6] if item.get("text"))
                else:
                    text = "No direct memory matches yet for that question."
            except HindsightError:
                text = self._fallback_assistant(project["id"], query)
        else:
            text = self._reflect_or_fallback(
                project,
                query=query,
                context=self._project_context(project["id"]),
                fallback=self._fallback_assistant(project["id"], query),
            )
        return {"text": text}

    def seed_demo(self) -> Dict[str, Any]:
        state = self.store.get_state()
        if state["projects"]:
            return self.snapshot()
        project = self.create_project(
            {
                "name": "CollabCore",
                "description": "AI project manager for student teams using Hindsight memory.",
                "goal": "Keep roles, meetings, and tasks aligned for the hackathon demo.",
                "due_date": "2026-03-29",
                "status": "planning",
                "color": "#4f6cf7",
            }
        )
        self.add_team_member(
            {
                "project_id": project["id"],
                "name": "Aisha Khan",
                "email": "aisha@collabcore.dev",
                "role": "Product Lead",
                "skills": "Roadmaps, demo narrative, user research",
                "capacity": "full time",
            }
        )
        self.add_team_member(
            {
                "project_id": project["id"],
                "name": "Rohan Patel",
                "email": "rohan@collabcore.dev",
                "role": "Backend Engineer",
                "skills": "Python, APIs, memory orchestration",
                "capacity": "full time",
            }
        )
        self.add_team_member(
            {
                "project_id": project["id"],
                "name": "Meera Das",
                "email": "meera@collabcore.dev",
                "role": "Frontend Engineer",
                "skills": "UI systems, accessibility, polish",
                "capacity": "part time",
            }
        )
        self.add_task(
            {
                "project_id": project["id"],
                "title": "Design the new dashboard",
                "description": "Match the CollabCore reference layout.",
                "assignee": "Meera Das",
                "priority": "high",
                "status": "in-progress",
                "deadline": "2026-03-25",
            }
        )
        self.add_task(
            {
                "project_id": project["id"],
                "title": "Connect Hindsight memory flows",
                "description": "Retain team changes, meeting notes, and task updates.",
                "assignee": "Rohan Patel",
                "priority": "high",
                "status": "review",
                "deadline": "2026-03-26",
            }
        )
        self.add_task(
            {
                "project_id": project["id"],
                "title": "Prepare judge demo story",
                "description": "Show how memory improves coordination.",
                "assignee": "Aisha Khan",
                "priority": "medium",
                "status": "todo",
                "deadline": "2026-03-28",
            }
        )
        self.log_meeting(
            {
                "project_id": project["id"],
                "title": "Sprint Kickoff",
                "scheduled_for": "2026-03-23T10:00",
                "attendees": "Aisha Khan, Rohan Patel, Meera Das",
                "notes": (
                    "The team agreed to focus on a polished dashboard, project-specific views, "
                    "and a visible Hindsight-powered AI assistant. Rohan will handle the memory integration, "
                    "Meera owns the UI rebuild, and Aisha will shape the judging story."
                ),
            }
        )
        return self.snapshot()

    def _project_view(self, project: Dict[str, Any], state: Dict[str, Any]) -> Dict[str, Any]:
        members = [item for item in state["team_members"] if item["project_id"] == project["id"]]
        tasks = [item for item in state["tasks"] if item["project_id"] == project["id"]]
        meetings = [item for item in state["meetings"] if item["project_id"] == project["id"]]
        decisions = [item for item in state["decisions"] if item["project_id"] == project["id"]]
        done = len([item for item in tasks if item["status"] == "done"])
        overdue = len([item for item in tasks if item["status"] != "done" and item["deadline"] and item["deadline"] < now_iso()[:10]])
        return {
            **project,
            "bank_id": self.bank_id(project),
            "counts": {
                "team_members": len(members),
                "tasks": len(tasks),
                "active_tasks": len([item for item in tasks if item["status"] != "done"]),
                "meetings": len(meetings),
                "decisions": len(decisions),
                "overdue": overdue,
            },
            "progress": round((done / len(tasks)) * 100) if tasks else 0,
            "members": members,
            "tasks_list": tasks,
            "meetings_list": meetings,
            "decisions_list": decisions,
        }

    def _retain(
        self,
        project: Dict[str, Any],
        content: str,
        context: str,
        tags: List[str],
        timestamp: Optional[str] = None,
    ) -> Dict[str, Any]:
        try:
            return self.hindsight.retain(
                bank_id=self.bank_id(project),
                items=[
                    {
                        "content": content,
                        "context": context,
                        "timestamp": timestamp or now_iso(),
                        "tags": tags,
                    }
                ],
            )
        except HindsightError:
            return {"success": False}

    def _reflect_or_fallback(self, project: Dict[str, Any], query: str, context: str, fallback: str) -> str:
        try:
            response = self.hindsight.reflect(bank_id=self.bank_id(project), query=query, context=context)
            return response.get("text", "").strip() or fallback
        except HindsightError:
            return fallback

    def _fallback_assistant(self, project_id: str, query: str) -> str:
        context = self._project_context(project_id)
        return (
            "Hindsight reflection is unavailable right now, so here is a local project snapshot.\n\n"
            f"Question: {query}\n\n{context}"
        )

    def _project_context(self, project_id: str) -> str:
        state = self.store.get_state()
        project = self._require_project(project_id, state)
        members = [item for item in state["team_members"] if item["project_id"] == project_id]
        tasks = [item for item in state["tasks"] if item["project_id"] == project_id]
        meetings = [item for item in state["meetings"] if item["project_id"] == project_id]
        decisions = [item for item in state["decisions"] if item["project_id"] == project_id]
        member_lines = "\n".join(
            f"- {item['name']} | {item['role']} | {item['skills'] or 'skills not listed'}"
            for item in members
        ) or "- No team members"
        task_lines = "\n".join(
            f"- {item['title']} | {item['status']} | {item['priority']} | assignee: {item['assignee'] or 'unassigned'} | deadline: {item['deadline'] or 'not set'}"
            for item in tasks
        ) or "- No tasks"
        meeting_lines = "\n".join(
            f"- {item['title']} | attendees: {item['attendees'] or 'not listed'} | summary: {item['summary']}"
            for item in meetings[-4:]
        ) or "- No meetings"
        decision_lines = "\n".join(
            f"- {item['title']} | {item['summary']}"
            for item in decisions[-5:]
        ) or "- No decisions"
        return (
            f"Project: {project['name']}\n"
            f"Description: {project['description'] or 'n/a'}\n"
            f"Goal: {project['goal'] or 'n/a'}\n"
            f"Status: {project['status']}\n"
            f"Team members:\n{member_lines}\n"
            f"Tasks:\n{task_lines}\n"
            f"Meetings:\n{meeting_lines}\n"
            f"Decisions:\n{decision_lines}"
        )

    def _require_project(self, project_id: str, state: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        current = state or self.store.get_state()
        project = next((item for item in current["projects"] if item["id"] == project_id), None)
        if not project:
            raise KeyError("Project not found")
        return project


class RequestHandler(BaseHTTPRequestHandler):
    service: GroupProjectManagerService

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/":
            return self._serve_file(STATIC_DIR / "index.html", "text/html; charset=utf-8")
        if parsed.path.startswith("/static/"):
            relative = parsed.path.replace("/static/", "", 1)
            return self._serve_file(STATIC_DIR / relative, self._guess_type(relative))
        if parsed.path == "/api/state":
            return self._json(self.service.snapshot())
        return self._json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        try:
            payload = self._read_json()
            if parsed.path == "/api/projects":
                self._require(payload, "name")
                return self._json(self.service.create_project(payload), status=HTTPStatus.CREATED)
            if parsed.path == "/api/team-members":
                self._require(payload, "project_id", "name", "role")
                return self._json(self.service.add_team_member(payload), status=HTTPStatus.CREATED)
            if parsed.path == "/api/tasks":
                self._require(payload, "project_id", "title")
                return self._json(self.service.add_task(payload), status=HTTPStatus.CREATED)
            if parsed.path == "/api/meetings":
                self._require(payload, "project_id", "title", "notes")
                return self._json(self.service.log_meeting(payload), status=HTTPStatus.CREATED)
            if parsed.path == "/api/assistant":
                self._require(payload, "project_id", "query")
                return self._json(self.service.assistant_answer(payload))
            if parsed.path == "/api/demo/seed":
                return self._json(self.service.seed_demo())
            match = re.fullmatch(r"/api/tasks/([^/]+)/status", parsed.path)
            if match:
                self._require(payload, "status")
                return self._json(self.service.update_task_status(match.group(1), payload["status"].strip()))
        except KeyError as exc:
            return self._json({"error": str(exc)}, status=HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            return self._json({"error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
        except HindsightError as exc:
            return self._json({"error": str(exc)}, status=HTTPStatus.BAD_GATEWAY)
        return self._json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _read_json(self) -> Dict[str, Any]:
        content_length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(content_length) if content_length else b"{}"
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError("Invalid JSON body") from exc

    def _json(self, payload: Dict[str, Any], status: HTTPStatus = HTTPStatus.OK) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _serve_file(self, path: Path, content_type: str) -> None:
        if not path.exists() or not path.is_file():
            return self._json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)
        body = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _guess_type(self, filename: str) -> str:
        if filename.endswith(".css"):
            return "text/css; charset=utf-8"
        if filename.endswith(".js"):
            return "application/javascript; charset=utf-8"
        return "text/plain; charset=utf-8"

    def _require(self, payload: Dict[str, Any], *fields: str) -> None:
        missing = [field for field in fields if not str(payload.get(field, "")).strip()]
        if missing:
            raise ValueError(f"Missing required fields: {', '.join(missing)}")


def create_server() -> ThreadingHTTPServer:
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    store = ProjectStore(DATA_FILE)
    hindsight = HindsightClient(
        base_url=os.getenv("HINDSIGHT_BASE_URL", "http://127.0.0.1:8888"),
        api_key=os.getenv("HINDSIGHT_API_KEY"),
    )
    RequestHandler.service = GroupProjectManagerService(store=store, hindsight=hindsight)
    return ThreadingHTTPServer((host, port), RequestHandler)


if __name__ == "__main__":
    server = create_server()
    host, port = server.server_address
    print(f"CollabCore running at http://{host}:{port}")
    server.serve_forever()


