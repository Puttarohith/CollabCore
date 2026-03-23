import json
from typing import Any, Dict, List, Optional, Tuple
from urllib import error, request


class HindsightError(RuntimeError):
    pass


class HindsightClient:
    def __init__(self, base_url: str, api_key: Optional[str] = None, timeout: int = 20) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key.strip() if api_key else None
        self.timeout = timeout

    def health(self) -> Tuple[bool, str]:
        try:
            self._request("GET", "/health")
            return True, "Connected to Hindsight."
        except HindsightError as exc:
            return False, str(exc)

    def retain(self, bank_id: str, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        return self._request("POST", f"/v1/default/banks/{bank_id}/memories", {"items": items, "async": False})

    def recall(self, bank_id: str, query: str, tags: Optional[List[str]] = None, budget: str = "mid") -> Dict[str, Any]:
        payload: Dict[str, Any] = {"query": query, "budget": budget, "max_tokens": 1024}
        if tags:
            payload["tags"] = tags
        return self._request("POST", f"/v1/default/banks/{bank_id}/memories/recall", payload)

    def reflect(self, bank_id: str, query: str, context: Optional[str] = None, budget: str = "mid") -> Dict[str, Any]:
        payload: Dict[str, Any] = {"query": query, "budget": budget, "include": {"facts": {}}}
        if context:
            payload["context"] = context
        return self._request("POST", f"/v1/default/banks/{bank_id}/reflect", payload)

    def _request(self, method: str, path: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        data = None
        headers = {"Accept": "application/json"}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        req = request.Request(url=url, data=data, headers=headers, method=method)
        try:
            with request.urlopen(req, timeout=self.timeout) as response:
                raw = response.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except error.HTTPError as exc:
            details = exc.read().decode("utf-8", errors="ignore")
            raise HindsightError(f"Hindsight request failed ({exc.code}): {details or exc.reason}") from exc
        except error.URLError as exc:
            raise HindsightError(
                f"Could not reach Hindsight at {self.base_url}. Start Hindsight Cloud/open source and set HINDSIGHT_BASE_URL if needed."
            ) from exc
