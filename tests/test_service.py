import tempfile
import unittest
from pathlib import Path

from app import GroupProjectManagerService, ProjectStore


class FakeHindsight:
    base_url = "http://localhost:8888"

    def health(self):
        return True, "ok"

    def retain(self, **kwargs):
        return {"ok": True}

    def reflect(self, **kwargs):
        return {"text": "reflected"}

    def recall(self, **kwargs):
        return {"results": [{"text": "memory item"}]}


class ServiceTests(unittest.TestCase):
    def test_legacy_state_is_normalized(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "state.json"
            path.write_text(
                '{"project":{"name":"Legacy","description":"Old"},"team_members":[],"tasks":[],"meetings":[],"decisions":[]}',
                encoding="utf-8",
            )
            store = ProjectStore(path)
            state = store.get_state()
            self.assertIn("projects", state)
            self.assertEqual(state["projects"][0]["name"], "Legacy")

    def test_snapshot_returns_project_counts(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = ProjectStore(Path(tmp) / "state.json")
            service = GroupProjectManagerService(store, FakeHindsight())
            project = service.create_project({"name": "Demo", "status": "planning"})
            service.add_task({"project_id": project["id"], "title": "Build UI", "status": "todo", "priority": "medium"})
            snapshot = service.snapshot()
            self.assertEqual(snapshot["projects"][0]["counts"]["tasks"], 1)


if __name__ == "__main__":
    unittest.main()
