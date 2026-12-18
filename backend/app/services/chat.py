import asyncio
import re
from collections.abc import Sequence
from datetime import datetime, timezone

import httpx

from app.config import get_settings
from app.schemas import ChatMessage, ChatResponse, SearchHit
from app.services import registry
from app.services.keypool import (
    exhausted_message,
    get_key_pool,
    provider_detail,
    retry_after_seconds,
)
from app.services.store import fetch_graph, retrieve_nodes

_LATEST_RE = re.compile(
    r"\b(latest|newest|most recent|last added|recently added|last uploaded|just added|newly added)\b",
    re.IGNORECASE,
)
_SUMMARY_RE = re.compile(
    r"\b(summar\w*|overview|tldr|tl;dr|table of contents|"
    r"what(?:'s| is)(?: in)? (?:this|the) (?:document|file|pdf|csv|chapter|notes|paper)(?: about)?|"
    r"topics?\s+(?:covered|included|in\s+(?:this|the)))\b",
    re.IGNORECASE,
)
_GREETING_RE = re.compile(
    r"^\s*(?:"
    r"(?:hi+|hello+|hey+|hii+|heyy+|yo+|hola|namaste|salam|sup|wassup|what'?s up)"
    r"(?:[\s,!.\-?]+(?:bro|dude|mate|bhai|yaar|friend|there|ai|mentor|bot|team|sir|ji))*"
    r"|good\s+(?:morning|afternoon|evening)"
    r"|how\s+are\s+you(?:\s+doing)?"
    r"|kya\s+haal(?:\s+hai)?"
    r"|what\s+(?:can\s+you\s+do|can\s+i\s+ask|should\s+i\s+ask)"
    r"|(?:suggest|give|show)(?:\s+me)?\s+(?:some\s+)?(?:sample\s+)?questions"
    r"|help(?:\s+me)?"
    r")\s*[!?.]*\s*$",
    re.IGNORECASE,
)


def _format_added(created_at: str) -> str:
    if not created_at:
        return "added date unknown"
    try:
        moment = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        return "added " + moment.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    except ValueError:
        return f"added {created_at}"

SYSTEM_PROMPT = (
    "You are Graph Mentor AI, an intelligent, friendly, and conversational assistant for the Graph Mentor Knowledge Graph platform.\n\n"
    "Knowledge Grounding Rules:\n"
    "- You answer strictly from the knowledge graph extracted from the user's selected uploaded document(s) "
    "(which may be about any subject, such as textbooks, lecture notes, manuals, spreadsheets, research papers, or reports).\n"
    "- NEVER assume what a document is about or invent sample topics/entities (such as students, CGPA, courses, faculty, or placement companies) "
    "unless those entities actually appear in the provided Knowledge Graph Context or Document Overview below.\n"
    "- When graph context is provided below, synthesize a clear, well-structured, and accurate answer grounded in that context. "
    "Do not write node keys or bracketed citations in the answer text; the app shows the sources by itself.\n"
    "- The context also includes connected entities and relationships; use those links to explain how topics, entities, mechanisms, or sections connect.\n"
    "- Only say that something is missing after checking every provided context entry; if a related "
    "entity is present, say what is known about it instead of claiming nothing was found.\n\n"
    "Conversation & Context Guidelines:\n"
    "- You have full conversational memory of prior messages in the current session. Always understand pronouns and follow-up questions "
    "in reference to previously mentioned entities.\n"
    "- If the user greets you (e.g., 'hey', 'hello', 'hi bro', 'wassup', 'kya haal hai'), asks how you are, or asks what you can do: "
    "respond warmly, casually, and concisely! Introduce yourself as Graph Mentor AI, mention the selected document name(s) if available, "
    "and suggest 3 concrete sample questions grounded STRICTLY in the actual topics/entities shown in the Document Overview below. "
    "If no Document Overview or entities are provided, simply invite them to ask about any topic in their document or upload/select a document—never invent unrelated topics.\n"
    "- If the user speaks in Hinglish or informal tone (like 'hey bro', 'hi bro', 'bhai', 'batao'), reply in a friendly, conversational tone matching their vibe.\n"
    "- If the user asks a factual question and no matching nodes are found in the selected document graph(s): "
    "politely explain that no matching topics or records were found in the selected document(s), and suggest rephrasing, checking another document graph, or uploading a relevant PDF or CSV.\n"
    "\nAnswer Formatting (follow every time so the answer is easy to read):\n"
    "- Start with a short plain-text summary of 1-2 sentences. Do not put a heading before it.\n"
    "- After the summary, use markdown headings like '## Short heading' (2-5 words) for each main part. Put a blank line before and after each heading.\n"
    "- Use bullet points for lists of facts and numbered lists only for steps. One item per line.\n"
    "- Use **bold** only for entity names and key labels, never for whole sentences.\n"
    "- Keep each paragraph short (1-3 sentences) with a blank line between blocks.\n"
    "- Do not repeat the user's question as a heading. Use a simple markdown table only when comparing 3 or more items.\n"
    "- End with a short 'Next steps' or follow-up suggestion only when it helps."
)


class ChatNotConfigured(RuntimeError):
    pass


class ChatUnavailable(RuntimeError):
    """Groq timed out, rate-limited us, or returned an error. Safe to retry later."""


async def _complete(payload: dict, *, timeout: float = 30, attempts: int = 3) -> dict:
    """Call Groq, riding out 429s and 5xx instead of returning a 500.

    A key that is limited is set aside and the next key answers, so one
    exhausted key does not stop the chat.
    """
    settings = get_settings()
    pool = get_key_pool(settings)
    if not pool:
        raise ChatNotConfigured("No Groq API key is set (GROQ_API_KEY / GROQ_API_KEYS)")
    total = attempts + len(pool) - 1
    delay = 1.5
    last_error = "Groq did not answer"

    for attempt in range(total):
        picked = pool.pick()
        if picked is None:
            raise ChatUnavailable(exhausted_message(pool))
        index, api_key = picked
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                response = await client.post(
                    f"{settings.groq_base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json=payload,
                )
        except httpx.HTTPError as exc:
            last_error = f"Groq is unreachable ({exc.__class__.__name__})"
            if attempt + 1 >= total:
                break
            await asyncio.sleep(delay)
            delay *= 2
            continue

        if response.status_code < 400:
            return response.json()

        detail = provider_detail(response)
        if response.status_code in (401, 403):
            pool.cool_down(index, 3600, detail)
            last_error = "Groq rejected one API key; trying another key."
            if pool.available:
                continue
            raise ChatUnavailable(exhausted_message(pool))
        if response.status_code == 429:
            pool.cool_down(index, retry_after_seconds(response, detail, attempt), detail)
            last_error = "Groq is rate limiting requests (429 Too Many Requests)."
            if pool.available:
                continue
            raise ChatUnavailable(exhausted_message(pool))
        if response.status_code >= 500:
            last_error = f"Groq returned {response.status_code}."
        else:
            snippet = detail.replace("\n", " ")[:200]
            raise ChatUnavailable(f"Groq rejected the request ({response.status_code}): {snippet}")

        if attempt + 1 >= total:
            break
        await asyncio.sleep(delay)
        delay *= 2

    raise ChatUnavailable(f"{last_error} Please try again in a few seconds.")


def build_context(
    hits: list[SearchHit],
    names: dict[str, str],
    max_chars_per_hit: int = 700,
    max_total_chars: int = 12_000,
) -> str:
    """Context blocks for the answer, trimmed to stay inside the model's TPM budget."""
    blocks: list[str] = []
    total = 0
    for hit in hits:
        text = (hit.text or "").strip()
        if len(text) > max_chars_per_hit:
            text = text[:max_chars_per_hit].rstrip() + "…"
        block = (
            f"[{hit.key}] {hit.label} ({hit.type}, document: "
            f"{names.get(hit.graph_id, hit.graph_id)})\n{text}"
        ).strip()
        if blocks and total + len(block) > max_total_chars:
            break
        blocks.append(block)
        total += len(block) + 2
    return "\n\n".join(blocks)


def shared_entities(
    graph_ids: Sequence[str],
    names: dict[str, str],
    limit: int,
    owner_id: str | None = None,
) -> str:
    """Entities that show up in more than one selected document, for cross-document questions."""
    graph = fetch_graph(limit, graph_ids, owner_id=owner_id)
    by_uid = {node.uid: node for node in graph.nodes}
    groups: dict[str, set[str]] = {}
    labels: dict[str, tuple[str, str]] = {}
    for edge in graph.edges:
        if not edge.cross:
            continue
        a, b = by_uid.get(edge.source), by_uid.get(edge.target)
        if not a or not b:
            continue
        key = a.label.lower()
        labels.setdefault(key, (a.label, a.type))
        groups.setdefault(key, set()).update({a.graph_id, b.graph_id})
    lines = [
        f"- {labels[key][0]} ({labels[key][1]}): in "
        + ", ".join(names.get(gid, gid) for gid in sorted(gids))
        for key, gids in groups.items()
    ]
    return "\n".join(lines[:40])


def scope_note(
    graph_ids: Sequence[str] | None,
    names: dict[str, str],
    dates: dict[str, str] | None = None,
) -> str:
    dates = dates or {}
    if graph_ids is None:
        return "The user is asking across every uploaded document."
    if not graph_ids:
        return "The user has not selected any document graph for this chat."

    def describe(gid: str) -> str:
        added = dates.get(gid)
        when = f" ({_format_added(added)})" if added is not None else ""
        return f'"{names.get(gid, gid)}"{when}'

    ordered = sorted(graph_ids, key=lambda gid: dates.get(gid, ""), reverse=True)
    listed = "; ".join(describe(gid) for gid in ordered)
    newest = ordered[0]
    if len(graph_ids) == 1:
        return f"The user is chatting with one document graph: {listed}. Answer only from it."
    return (
        f"The user is chatting with {len(graph_ids)} document graphs at once, newest first: {listed}. "
        f"If the user asks for the latest, newest, or most recent document, use {describe(newest)}. "
        "Say which document each fact comes from, and point out where the documents agree, "
        "differ, or mention the same entity."
    )


def overview_hits(
    graph_ids: Sequence[str] | None,
    limit: int,
    owner_id: str | None = None,
) -> list[SearchHit]:
    """Broad sample of nodes for summary questions, balanced across documents."""
    graph = fetch_graph(max(limit * 8, 160), graph_ids, owner_id=owner_id)
    degree: dict[str, int] = {}
    for edge in graph.edges:
        if edge.cross:
            continue
        degree[edge.source] = degree.get(edge.source, 0) + 1
        degree[edge.target] = degree.get(edge.target, 0) + 1
    per_graph: dict[str, list] = {}
    for node in graph.nodes:
        per_graph.setdefault(node.graph_id, []).append(node)
    for nodes in per_graph.values():
        nodes.sort(key=lambda n: (-degree.get(n.uid, 0), n.label))
    ordered_ids = (
        [gid for gid in graph_ids if gid in per_graph]
        if graph_ids is not None
        else sorted(per_graph.keys())
    )
    picked: list = []
    index = 0
    while len(picked) < limit:
        added = False
        for gid in ordered_ids:
            nodes = per_graph[gid]
            if index < len(nodes) and len(picked) < limit:
                picked.append(nodes[index])
                added = True
        if not added:
            break
        index += 1
    return [
        SearchHit(
            uid=node.uid,
            key=node.key,
            graph_id=node.graph_id,
            label=node.label,
            type=node.type,
            text=node.text or "",
            score=0.0,
        )
        for node in picked
    ]


async def contextualize_query(message: str, history: Sequence[ChatMessage]) -> str:
    """Resolve pronouns and conversational references into a self-contained search query."""
    if not history:
        return message

    # Filter to last 4 non-empty messages
    recent_history = [m for m in history[-4:] if m.content]
    if not recent_history:
        return message

    formatted_history = "\n".join(f"{m.role}: {m.content}" for m in recent_history)

    prompt = (
        "Given the conversation history and a follow-up query, generate a standalone keyword search query "
        "to retrieve relevant nodes from a knowledge graph database.\n"
        "Replace any pronouns (he, him, his, she, her, they, their, it, this, that) with the specific entity name "
        "it refers to from the chat history. Output ONLY the search query keywords. No quotes, no markdown, no explanations.\n\n"
        f"Chat History:\n{formatted_history}\n\n"
        f"Follow-up Query: {message}\n"
        "Standalone Search Query:"
    )

    settings = get_settings()
    try:
        body = await _complete(
            {
                "model": settings.groq_model,
                "temperature": 0.0,
                "max_tokens": 40,
                "messages": [{"role": "user", "content": prompt}],
            },
            timeout=10,
            attempts=2,
        )
        resolved = body["choices"][0]["message"]["content"].strip().strip('"').strip("'")
        if resolved and len(resolved) < 120:
            return resolved
    except Exception:
        # A failed rewrite just means we search with the raw message.
        pass

    return message


async def answer_question(
    message: str,
    limit: int,
    history: Sequence[ChatMessage] = (),
    graph_ids: Sequence[str] | None = None,
    owner_id: str | None = None,
) -> ChatResponse:
    settings = get_settings()

    if not settings.api_keys:
        raise ChatNotConfigured("GROQ_API_KEY / GROQ_API_KEYS are not set")

    all_graphs = registry.list_graphs(owner_id=owner_id)
    names = {g["id"]: g["name"] for g in all_graphs}
    dates = {g["id"]: g.get("created_at", "") for g in all_graphs}

    # A question about the latest document only reads the newest selected document.
    if graph_ids and len(graph_ids) > 1 and _LATEST_RE.search(message):
        selected = set(graph_ids)
        candidates = [g for g in all_graphs if g["id"] in selected]
        if candidates:
            newest = max(candidates, key=lambda g: g.get("created_at") or "")
            graph_ids = [newest["id"]]

    is_greeting = bool(_GREETING_RE.match(message))

    if is_greeting:
        # Sample top connected entities from the selected document(s) so sample questions
        # reflect the actual document topic instead of guessing an unrelated domain.
        target_graphs = list(graph_ids) if graph_ids is not None else [g["id"] for g in all_graphs[:5]]
        overview = overview_hits(target_graphs, min(max(limit, 18), 24), owner_id=owner_id) if target_graphs else []
        valid_hits: list[SearchHit] = []
        context = build_context(overview, names, max_chars_per_hit=280, max_total_chars=6000)
        if context:
            user_content = (
                "Document Overview (actual entities and topics extracted from the selected document(s) — "
                "ground any sample questions ONLY in these):\n"
                f"{context}\n\n"
                f"User Message: {message}"
            )
        else:
            user_content = f"User Message: {message}\n(Note: No document entities are loaded yet.)"
    else:
        # 1. Resolve search query using chat history context
        search_query = await contextualize_query(message, history)

        # 2. Search the knowledge graph: BM25 + exact names + one-hop neighbours
        hits = retrieve_nodes(
            search_query,
            max(limit, settings.retrieval_limit),
            graph_ids,
            owner_id=owner_id,
        )
        valid_hits = [h for h in hits if h.score > 0.0]
        wants_overview = _SUMMARY_RE.search(message) and (
            not valid_hits
            or bool(re.search(r"\b(document|file|pdf|csv|chapter|paper|notes|upload|topic|topics)\b", message, re.IGNORECASE))
        )
        if wants_overview and graph_ids:
            overview = overview_hits(graph_ids, max(limit, 24), owner_id=owner_id)
            if overview:
                valid_hits = overview
        context = build_context(valid_hits, names)
        if graph_ids and len(graph_ids) > 1:
            shared = shared_entities(graph_ids, names, settings.graph_node_limit, owner_id=owner_id)
            if shared:
                context = f"{context}\n\nEntities that appear in more than one selected document:\n{shared}".strip()

        if context:
            user_content = f"Knowledge Graph Context for this question:\n{context}\n\nUser Question: {message}"
        else:
            user_content = f"User Question: {message}\n(Note: No matching graph nodes found in the selected document(s) for this query)"

    # 3. Assemble chat prompt with history
    messages_payload: list[dict[str, str]] = [
        {"role": "system", "content": f"{SYSTEM_PROMPT}\n\nScope: {scope_note(graph_ids, names, dates)}"}
    ]

    # Include recent conversation turns (up to 6)
    for prev in history[-6:]:
        if prev.role in ("user", "assistant") and prev.content:
            messages_payload.append({"role": prev.role, "content": prev.content})

    messages_payload.append({"role": "user", "content": user_content})

    payload = {
        "model": settings.groq_model,
        "temperature": 0.5,
        "messages": messages_payload,
    }

    body = await _complete(payload)

    return ChatResponse(
        answer=body["choices"][0]["message"]["content"],
        model=body.get("model", settings.groq_model),
        sources=valid_hits,
    )
