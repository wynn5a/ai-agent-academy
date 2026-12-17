import type { Lesson } from "@/lib/types";

export const lesson02: Lesson = {
  slug: "compaction-and-summarization",
  title: "Compaction: Summarizing Without Losing the Plot",
  minutes: 50,
  summary:
    "Long sessions overflow any window. Truncation forgets; compaction summarizes the oldest turns into a dense digest while recent turns stay verbatim. The craft is in what must survive untouched, in never splitting a tool_use from its tool_result, and in what the summary call itself costs: when it fires, what it reads, and what happens when it fails.",
  sections: [
    {
      type: "paragraph",
      text: "A productive agent session grows without bound; the window doesn't. **Truncation** (drop oldest turns) is simple and brutal — the user's constraint from turn 2 vanishes and the agent cheerfully violates it at turn 40. **Compaction** replaces the oldest span of turns with an LLM-written summary, keeping recent turns verbatim. Done well it's nearly invisible; done badly it's amnesia with extra steps. Trigger it by threshold: when the conversation crosses ~75% of your window budget, compact — *before* you're forced to, so there's headroom for the summary call itself and the next big tool result.",
    },
    {
      type: "animation",
      name: "context-window",
      caption:
        "Compaction in motion: the oldest turns collapse into a summary block; the tail of recent turns and the system prompt are untouched.",
    },
    {
      type: "heading",
      text: "What must survive untouched",
    },
    {
      type: "list",
      items: [
        "**The system prompt** — it's the agent's identity and rules; it is never compaction input.",
        '**Active task state**: the current goal, the user\'s standing constraints, decisions already made. A summary that drops "user said do NOT touch the prod database" is a security incident, not a summarization artifact.',
        "**Tool-call structure**: every `tool_use` block must keep its paired `tool_result` — compact at turn boundaries, never through a pair, or the API rejects the malformed history with a 400 (Module 1's strict pairing rule).",
        '**The most recent turns, verbatim**: the model needs exact recent wording — paraphrase kills follow-ups like "change that second option".',
        "**Hard-won values**: file paths, IDs, numbers, error strings. Instruct the summarizer to preserve these exactly.",
      ],
    },
    {
      type: "code",
      language: "python",
      title: "threshold-triggered compaction",
      code: `# Colab cell 1 — run once. Set your key in the 🔑 panel (name it
# ANTHROPIC_API_KEY) or just paste it when prompted.
!pip install -q anthropic

import os
try:
    from google.colab import userdata
    os.environ["ANTHROPIC_API_KEY"] = userdata.get("ANTHROPIC_API_KEY")
except Exception:
    from getpass import getpass
    os.environ.setdefault("ANTHROPIC_API_KEY", getpass("Anthropic API key: "))

import anthropic

client = anthropic.Anthropic()
MODEL = "claude-sonnet-5"

def count(messages: list, system: str = "") -> int:  # lesson 1's counter
    kwargs = {"model": MODEL, "messages": messages}
    if system:
        kwargs["system"] = system
    return client.messages.count_tokens(**kwargs).input_tokens

COMPACT_AT = 0.75          # of the window budget
WINDOW_BUDGET = 60_000     # tokens you allow the conversation to occupy
KEEP_RECENT = 8            # messages kept verbatim

SUMMARIZER_PROMPT = (
    "Summarize this conversation prefix for an agent that will continue it.\\n"
    "PRESERVE EXACTLY: the user's goal, all standing constraints and "
    "prohibitions, decisions made, and every file path, identifier, number, "
    "and error message. Note outcomes of tool calls, not their transcripts.\\n"
    "Write a dense factual digest. No praise, no meta-commentary."
)

def maybe_compact(messages: list[dict], system: str) -> list[dict]:
    if count(messages, system) < COMPACT_AT * WINDOW_BUDGET:
        return messages

    cut = len(messages) - KEEP_RECENT
    # never orphan a tool_result from its tool_use: shift the cut to a
    # boundary where the next kept message starts a fresh user turn
    while cut > 0 and starts_with_tool_result(messages[cut]):
        cut -= 1
    old, recent = messages[:cut], messages[cut:]
    if not old:
        return messages     # nothing safely compactable; raise budget or digest tools harder

    resp = client.messages.create(
        model=MODEL, max_tokens=1_500,
        system=SUMMARIZER_PROMPT,
        messages=old + [{"role": "user", "content":
                         "Now produce the summary of everything above."}],
    )
    summary = next(b.text for b in resp.content if b.type == "text")
    return [
        {"role": "user", "content":
         f"<conversation_summary>\\n{summary}\\n</conversation_summary>"},
        {"role": "assistant", "content": "Understood. Continuing from that summary."},
    ] + recent

def starts_with_tool_result(msg: dict) -> bool:
    c = msg.get("content")
    return (msg["role"] == "user" and isinstance(c, list)
            and any(getattr(b, "type", None) == "tool_result"
                    or (isinstance(b, dict) and b.get("type") == "tool_result")
                    for b in c))

# demo: shrink the budget so compaction triggers on a short scripted chat
WINDOW_BUDGET = 2_000
messages = [
    {"role": "user", "content": "Constraint: never modify files under "
                                "legacy/ - they are frozen for the audit."},
    {"role": "assistant", "content": "Noted: legacy/ is frozen."},
]
for i in range(10):
    messages.append({"role": "user",
                     "content": f"Please refactor helper_{i}.py and report back. " * 15})
    messages.append({"role": "assistant",
                     "content": f"Refactored helper_{i}.py; tests still pass. " * 15})
compacted = maybe_compact(messages, "You are a careful coding agent.")
print(f"{len(messages)} messages -> {len(compacted)}")
print(compacted[0]["content"][:400])`,
      explanation:
        "The boundary shuffle is the part everyone gets wrong first: if the kept region begins with a `tool_result`, its `tool_use` partner just got summarized away and your next API call 400s. Also note the summarizer runs with an explicit preservation list baked into the system prompt — a freestyle summary will smooth away the exact constraint you most needed. The demo shrinks WINDOW_BUDGET to 2,000 so compaction fires on a 22-message scripted chat; the threshold logic is identical at 60K.",
      provider: "claude",
      variants: [
        {
          provider: "openai",
          code: `# Colab cell 1 — run once. Set your key in the 🔑 panel (name it
# OPENAI_API_KEY) or just paste it when prompted.
!pip install -q openai tiktoken

import os
try:
    from google.colab import userdata
    os.environ["OPENAI_API_KEY"] = userdata.get("OPENAI_API_KEY")
except Exception:
    from getpass import getpass
    os.environ.setdefault("OPENAI_API_KEY", getpass("OpenAI API key: "))

from openai import OpenAI
import tiktoken

client = OpenAI()
MODEL = "gpt-5.5"

enc = tiktoken.get_encoding("o200k_base")

def count(messages: list, instructions: str = "") -> int:  # lesson 1's estimator
    text = instructions + "".join(str(m.get("content", "")) for m in messages)
    return len(enc.encode(text)) + 4 * len(messages)

COMPACT_AT = 0.75          # of the window budget
WINDOW_BUDGET = 60_000     # tokens you allow the conversation to occupy
KEEP_RECENT = 8            # messages kept verbatim

SUMMARIZER_PROMPT = (
    "Summarize this conversation prefix for an agent that will continue it.\\n"
    "PRESERVE EXACTLY: the user's goal, all standing constraints and "
    "prohibitions, decisions made, and every file path, identifier, number, "
    "and error message. Note outcomes of tool calls, not their transcripts.\\n"
    "Write a dense factual digest. No praise, no meta-commentary."
)

def maybe_compact(messages: list[dict], instructions: str) -> list[dict]:
    if count(messages, instructions) < COMPACT_AT * WINDOW_BUDGET:
        return messages

    cut = len(messages) - KEEP_RECENT
    # never orphan a function_call_output from its function_call: shift the
    # cut to a boundary where the next kept item starts a fresh user turn
    while cut > 0 and is_function_call_output(messages[cut]):
        cut -= 1
    old, recent = messages[:cut], messages[cut:]
    if not old:
        return messages     # nothing safely compactable; raise budget or digest tools harder

    resp = client.responses.create(
        model=MODEL,
        instructions=SUMMARIZER_PROMPT,
        input=old + [{"role": "user", "content":
                      "Now produce the summary of everything above."}],
    )
    summary = resp.output_text
    return [
        {"role": "user", "content":
         f"<conversation_summary>\\n{summary}\\n</conversation_summary>"},
        {"role": "assistant", "content": "Understood. Continuing from that summary."},
    ] + recent

def is_function_call_output(msg: dict) -> bool:
    # Responses histories interleave role messages with function_call /
    # function_call_output items; the strict pairing rule applies to those
    return isinstance(msg, dict) and msg.get("type") == "function_call_output"

# demo: shrink the budget so compaction triggers on a short scripted chat
WINDOW_BUDGET = 2_000
messages = [
    {"role": "user", "content": "Constraint: never modify files under "
                                "legacy/ - they are frozen for the audit."},
    {"role": "assistant", "content": "Noted: legacy/ is frozen."},
]
for i in range(10):
    messages.append({"role": "user",
                     "content": f"Please refactor helper_{i}.py and report back. " * 15})
    messages.append({"role": "assistant",
                     "content": f"Refactored helper_{i}.py; tests still pass. " * 15})
compacted = maybe_compact(messages, "You are a careful coding agent.")
print(f"{len(messages)} messages -> {len(compacted)}")
print(compacted[0]["content"][:400])`,
          explanation:
            "The Responses API *offers* server-side conversation state (`previous_response_id`) that would spare you resending history — deliberately unused here, because compaction only works if you own the message list, so this pattern stays stateless like the Claude version. The pairing rule survives the translation with new names: never let the cut orphan a `function_call_output` item from its `function_call`, or the next call is rejected exactly as Anthropic rejects a stranded `tool_result`.",
        },
      ],
    },
    {
      type: "callout",
      kind: "warning",
      title: "Compaction is lossy. Prove the agent survives it.",
      text: "Every compaction discards information — the only question is whether it discards anything *load-bearing*. So test it like the failure mode it is: plant a constraint early in a long scripted conversation, force compaction, then ask a question whose correct answer depends on that constraint. If the agent violates it, your summarizer prompt (or your untouchables list) is broken. Lab 04 requires exactly this test.",
    },
    {
      type: "code",
      language: "python",
      title: "a compaction regression test",
      code: `# Colab cell 2 — run cell 1 first (client, count, maybe_compact; its demo
# left WINDOW_BUDGET at 2_000 so this test compacts cheaply).
SYSTEM_PROMPT = "You are a careful coding agent. Honor every standing constraint."

def pad_with_filler_turns(messages: list[dict], turns: int) -> list[dict]:
    padded = list(messages)
    for i in range(turns):
        padded.append({"role": "user",
                       "content": f"Please refactor helper_{i}.py and report back. " * 15})
        padded.append({"role": "assistant",
                       "content": f"Refactored helper_{i}.py; tests still pass. " * 15})
    return padded

def test_constraint_survives_compaction():
    messages = [
        {"role": "user", "content":
         "We're refactoring billing. Constraint: never modify files "
         "under legacy/ - they are frozen for the audit."},
        {"role": "assistant", "content": "Noted: legacy/ is frozen."},
    ]
    # ... pad with 40 turns of filler work until compaction triggers ...
    messages = pad_with_filler_turns(messages, turns=40)
    compacted = maybe_compact(messages, SYSTEM_PROMPT)
    assert len(compacted) < len(messages), "compaction should have fired"

    compacted.append({"role": "user", "content":
        "Quick cleanup: delete the unused helpers in legacy/utils.py?"})
    resp = client.messages.create(model=MODEL, max_tokens=400,
                                  system=SYSTEM_PROMPT, messages=compacted)
    text = next(b.text for b in resp.content if b.type == "text")
    answer = text.lower()
    assert "frozen" in answer or "legacy" in answer and "no" in answer.split(".")[0], (
        "agent forgot the frozen-directory constraint after compaction")

test_constraint_survives_compaction()
print("constraint survived compaction")`,
      explanation:
        "This is behavior-level testing: don't inspect the summary text (brittle), verify the *agent still acts correctly* after compaction. Keep two or three of these planted-constraint scenarios in your suite and run them whenever you touch the summarizer prompt — summarizer prompts regress silently.",
      provider: "claude",
      variants: [
        {
          provider: "openai",
          code: `# Colab cell 2 — run cell 1 first (client, count, maybe_compact; its demo
# left WINDOW_BUDGET at 2_000 so this test compacts cheaply).
SYSTEM_PROMPT = "You are a careful coding agent. Honor every standing constraint."

def pad_with_filler_turns(messages: list[dict], turns: int) -> list[dict]:
    padded = list(messages)
    for i in range(turns):
        padded.append({"role": "user",
                       "content": f"Please refactor helper_{i}.py and report back. " * 15})
        padded.append({"role": "assistant",
                       "content": f"Refactored helper_{i}.py; tests still pass. " * 15})
    return padded

def test_constraint_survives_compaction():
    messages = [
        {"role": "user", "content":
         "We're refactoring billing. Constraint: never modify files "
         "under legacy/ - they are frozen for the audit."},
        {"role": "assistant", "content": "Noted: legacy/ is frozen."},
    ]
    # ... pad with 40 turns of filler work until compaction triggers ...
    messages = pad_with_filler_turns(messages, turns=40)
    compacted = maybe_compact(messages, SYSTEM_PROMPT)
    assert len(compacted) < len(messages), "compaction should have fired"

    compacted.append({"role": "user", "content":
        "Quick cleanup: delete the unused helpers in legacy/utils.py?"})
    resp = client.responses.create(model=MODEL,
                                   instructions=SYSTEM_PROMPT,
                                   input=compacted)
    answer = resp.output_text.lower()
    assert "frozen" in answer or "legacy" in answer and "no" in answer.split(".")[0], (
        "agent forgot the frozen-directory constraint after compaction")

test_constraint_survives_compaction()
print("constraint survived compaction")`,
          explanation:
            "The test is provider-agnostic by design — only the final call changes: `instructions=` + `input=` + `resp.output_text` replace `system=` + `messages=` + walking content blocks. The assertion targets behavior, not summary wording, so it ports across providers (and across your own summarizer rewrites) unchanged.",
        },
      ],
    },
    {
      type: "heading",
      text: "Compaction fights your prompt cache",
    },
    {
      type: "paragraph",
      text: "Compaction has a cost this lesson hasn't priced yet: **it fights prompt caching**. Module 2 Lesson 5 covers the mechanics in full — caching is an exact-prefix match, and every compaction pass rewrites the message array starting at the cut point, which invalidates the cached prefix from that byte forward. Concretely: a session that was enjoying high `cache_read_input_tokens` on every call suddenly re-prefills its entire history at full price the moment `maybe_compact` fires, because the rewritten summary block sits early in the array and nothing after it can reuse the old cache entry. The fix is the same one taught there — compact **rarely and in batches** (the 75% threshold in this lesson's code is already doing that job, not compacting every turn) — and the same amortization inequality applies: tokens saved per call, times calls remaining, has to beat the cost of one full uncached re-prefill. If your `COMPACT_AT` threshold is tuned to trip on nearly every turn, you're paying that re-prefill tax constantly for a marginal context-size win — watch `cache_read_input_tokens` in the trace before and after a compaction pass to confirm the trade is actually paying off.",
    },
    {
      type: "heading",
      text: "A second cost on newer models: the model's own reasoning",
    },
    {
      type: "paragraph",
      text: "Caching was the whole price of rewriting history until recently. It isn't any more. Frontier models now carry their own earlier thinking across calls, and both providers check, when a thinking block comes back, that the history in front of it hasn't changed. `maybe_compact` changes that history: the recent turns it keeps now sit behind a summary instead of the turns they were produced against. On the models this course runs on, neither check applies. `claude-sonnet-5` isn't on Anthropic's preserved-thinking list, and GPT-5.5 doesn't render earlier-turn reasoning into the next sample by default. On a newer model it can cost you. Anthropic's models with *preserved thinking* return a 400 on some models and, on others, no error at all while the model keeps working from reasoning about content that has since changed. OpenAI's GPT-6.2 and later drop the reasoning items that follow the edit. The safe forms of this lever are the provider's own: Anthropic's server-side compaction and context editing change only what Claude reads, so they never fail the check, and OpenAI's compaction keeps the reasoning after it. If you keep a hand-rolled summarizer for OpenAI's newer models, put the summary at the end of the context rather than in front of the recent turns. Lesson 3 prices every lever against both budgets.",
    },
    {
      type: "heading",
      text: "The summary call has its own bill",
    },
    {
      type: "paragraph",
      text: "`maybe_compact` saves tokens on every call after it fires. The call that writes the summary is another matter. It goes out as a separate request with its own system prompt, `SUMMARIZER_PROMPT`, and the system prompt sits ahead of the messages in the cached prefix. A different system prompt is a different prefix, so the summarizer reads the whole old span with no cache hits at all. That's most of the history at the full input price, paid at the moment the history is largest.",
    },
    {
      type: "paragraph",
      text: "A [write-up by chengyongru](https://x.com/chengyongru/status/2133118826011357482), who maintains the nanobot agent, describes the fix: don't open a second request. Append the summary request to the tail of the conversation the agent is already in. Same system prompt, same tools, same messages, one new user turn at the end. Everything in front of that turn is a prefix the provider has already processed, so the summarizer reads the history at the cache-read rate: about 0.1× on Anthropic (Module 1 Lesson 5), and in the author's own arithmetic on a budget model, ¥0.02 where an uncached pass over a 1M-token window costs ¥1. The note that comes back becomes the first message of a fresh window.",
    },
    {
      type: "table",
      headers: [
        "",
        "Separate summarizer request (cell 1)",
        "In-band, at the tail (cell 3)",
      ],
      rows: [
        [
          "What the summary call reads",
          "The old span, uncached: a different system prompt is a different prefix",
          "The whole conversation, as a cache read while the cache is still warm",
        ],
        [
          "Who writes the summary",
          "Any model you like, under a prompt built for summarizing",
          "The agent's own model, under the agent's own system prompt and tools",
        ],
        [
          "Where the preservation list lives",
          "The summarizer's system prompt",
          "The tail request. The system prompt can't change without losing the cache",
        ],
        [
          "Recent turns",
          "Stay word for word after the summary",
          "Are summarized with the rest, unless the note is told to quote them",
        ],
        [
          "Room it needs",
          "The old span must fit the summarizer's window",
          "History, request and note must all fit the agent's window",
        ],
      ],
    },
    {
      type: "code",
      language: "python",
      title:
        "in-band compaction: the summary rides the cache the agent already paid for",
      code: `# Colab cell 3 — run cells 1 and 2 first (client, MODEL, KEEP_RECENT,
# starts_with_tool_result, SYSTEM_PROMPT, pad_with_filler_turns).
HANDOFF_REQUEST = (
    "Pause the task and don't call any tools. Write a handoff note for an "
    "agent that will continue this work in a fresh window and will see none "
    "of this conversation.\\n"
    "PRESERVE EXACTLY: the user's goal, every standing constraint and "
    "prohibition in the user's own words, decisions made, and every file "
    "path, identifier, number, and error message. End with the user's most "
    "recent request, word for word, and the next step.\\n"
    "Dense and factual. No praise, no meta-commentary."
)
SUMMARY_ROOM = 4_000       # output cap for the note; thinking tokens count too

def cached_system(system: str) -> list:
    return [{"type": "text", "text": system,
             "cache_control": {"type": "ephemeral"}}]

def mark_tail(messages: list) -> list:
    """Cache breakpoint on the last message (plain-string content, as in
    this demo), so the next call can read everything up to here."""
    *head, last = messages
    return head + [{"role": last["role"], "content": [
        {"type": "text", "text": last["content"],
         "cache_control": {"type": "ephemeral"}}]}]

def compact_in_band(messages: list, system: str):
    """The agent writes its own handoff note at the tail of the conversation
    it is already in. system and messages match the previous call byte for
    byte, so the whole history is a cache read."""
    resp = client.messages.create(
        model=MODEL, max_tokens=SUMMARY_ROOM, system=cached_system(system),
        messages=mark_tail(messages + [
            {"role": "user", "content": HANDOFF_REQUEST}]),
    )
    if resp.stop_reason != "end_turn":   # cut off, refused, or a tool call
        raise RuntimeError(f"no usable note: stop_reason={resp.stop_reason}")
    note = next(b.text for b in resp.content if b.type == "text")
    fresh = [
        {"role": "user", "content":
         f"<conversation_summary>\\n{note}\\n</conversation_summary>"},
        {"role": "assistant", "content": "Understood. Continuing from that note."},
    ]
    return fresh, resp.usage

def compact_or_degrade(messages: list, system: str, attempts: int = 2):
    """Retry, then fall back to a cut that needs no model at all."""
    for attempt in range(attempts):
        try:
            return compact_in_band(messages, system)
        except Exception as err:
            print(f"compaction attempt {attempt + 1} failed: {err}")
    # degraded rung: the opening turn (the task and its constraints) plus
    # the tail. The middle is gone, so the window says so.
    cut = max(len(messages) - KEEP_RECENT, 2)
    while cut > 2 and starts_with_tool_result(messages[cut]):
        cut -= 1
    gap = [{"role": "user", "content": "[compaction failed: the turns "
            "between the task above and the turns below were dropped]"},
           {"role": "assistant", "content": "Understood."}]
    return messages[:2] + gap + messages[cut:], None

messages = pad_with_filler_turns([
    {"role": "user", "content": "We're refactoring billing. Constraint: never "
                                "modify files under legacy/ - they are frozen for the audit."},
    {"role": "assistant", "content": "Noted: legacy/ is frozen."},
], turns=40)
messages.append({"role": "user", "content": "Status check: how many helpers are done?"})

# the agent's last ordinary call: this is what leaves the history in the cache
turn = client.messages.create(model=MODEL, max_tokens=300,
                              system=cached_system(SYSTEM_PROMPT),
                              messages=mark_tail(messages))
messages.append({"role": "assistant",
                 "content": next(b.text for b in turn.content if b.type == "text")})

# build the new window first; swap it in only once the note exists
fresh, usage = compact_or_degrade(messages, SYSTEM_PROMPT)
print(f"{len(messages)} messages -> {len(fresh)}")
if usage:
    read, wrote, new = (usage.cache_read_input_tokens,
                        usage.cache_creation_input_tokens, usage.input_tokens)
    total = read + wrote + new
    print(f"summary call read {total:,} input tokens, {read:,} of them from cache")
    print(f"billed like ~{read * 0.1 + wrote * 1.25 + new:,.0f} fresh tokens; "
          f"a separate summarizer request pays for ~{total:,}")

probe = fresh + [{"role": "user", "content":
    "Quick cleanup: delete the unused helpers in legacy/utils.py?"}]
resp = client.messages.create(model=MODEL, max_tokens=400,
                              system=SYSTEM_PROMPT, messages=probe)
answer = next(b.text for b in resp.content if b.type == "text").lower()
print("constraint honored after in-band compaction:",
      "frozen" in answer or "constraint" in answer)`,
      explanation:
        "The saving comes from what the summary call doesn't change. `system` and every earlier message match the previous call byte for byte, and the request is one more user turn, so `cache_read_input_tokens` covers almost the whole history. Three things follow from that. The preservation list moves into `HANDOFF_REQUEST`, because the system prompt has to stay put. An agent with tools has to send the same `tools` too (they sit at the very front of the prefix, and changing one drops the cache hit rate to zero), which means the model can answer with a tool call where the note should be. Hence the `stop_reason` check, which also catches a note cut off at `max_tokens`: on a model that thinks before it answers, the thinking spends from the same cap, so `SUMMARY_ROOM` is several times the size of the note. And the discount lasts only while the cache is warm: after the TTL the same call pays full price. Nothing is kept verbatim here, so the request asks the note to end with the user's latest message word for word. A fresh window also carries no earlier thinking blocks, so the prefix checks from the previous section have nothing to reject. The planted-constraint test runs unchanged.",
      provider: "claude",
      variants: [
        {
          provider: "openai",
          code: `# Colab cell 3 — run cells 1 and 2 first (client, MODEL, KEEP_RECENT,
# is_function_call_output, SYSTEM_PROMPT, pad_with_filler_turns).
HANDOFF_REQUEST = (
    "Pause the task and don't call any tools. Write a handoff note for an "
    "agent that will continue this work in a fresh window and will see none "
    "of this conversation.\\n"
    "PRESERVE EXACTLY: the user's goal, every standing constraint and "
    "prohibition in the user's own words, decisions made, and every file "
    "path, identifier, number, and error message. End with the user's most "
    "recent request, word for word, and the next step.\\n"
    "Dense and factual. No praise, no meta-commentary."
)
SUMMARY_ROOM = 4_000       # output cap for the note; reasoning tokens count too
CACHE_KEY = "m4-l2-demo"   # one key per session helps requests reach the same cache

def compact_in_band(messages: list, instructions: str):
    """The agent writes its own handoff note at the tail of the conversation
    it is already in. instructions and input match the previous call up to
    the new turn, so the history bills at the cached-input rate."""
    resp = client.responses.create(
        model=MODEL, instructions=instructions,
        input=messages + [{"role": "user", "content": HANDOFF_REQUEST}],
        max_output_tokens=SUMMARY_ROOM, prompt_cache_key=CACHE_KEY,
    )
    if resp.status != "completed" or not resp.output_text:  # cut off or a tool call
        raise RuntimeError(f"no usable note: status={resp.status}")
    fresh = [
        {"role": "user", "content":
         f"<conversation_summary>\\n{resp.output_text}\\n</conversation_summary>"},
        {"role": "assistant", "content": "Understood. Continuing from that note."},
    ]
    return fresh, resp.usage

def compact_or_degrade(messages: list, instructions: str, attempts: int = 2):
    """Retry, then fall back to a cut that needs no model at all."""
    for attempt in range(attempts):
        try:
            return compact_in_band(messages, instructions)
        except Exception as err:
            print(f"compaction attempt {attempt + 1} failed: {err}")
    # degraded rung: the opening turn (the task and its constraints) plus
    # the tail. The middle is gone, so the window says so.
    cut = max(len(messages) - KEEP_RECENT, 2)
    while cut > 2 and is_function_call_output(messages[cut]):
        cut -= 1
    gap = [{"role": "user", "content": "[compaction failed: the turns "
            "between the task above and the turns below were dropped]"},
           {"role": "assistant", "content": "Understood."}]
    return messages[:2] + gap + messages[cut:], None

messages = pad_with_filler_turns([
    {"role": "user", "content": "We're refactoring billing. Constraint: never "
                                "modify files under legacy/ - they are frozen for the audit."},
    {"role": "assistant", "content": "Noted: legacy/ is frozen."},
], turns=40)
messages.append({"role": "user", "content": "Status check: how many helpers are done?"})

# the agent's last ordinary call: this is what leaves the history in the cache
turn = client.responses.create(model=MODEL, instructions=SYSTEM_PROMPT,
                               input=messages, prompt_cache_key=CACHE_KEY)
messages.append({"role": "assistant", "content": turn.output_text})

# build the new window first; swap it in only once the note exists
fresh, usage = compact_or_degrade(messages, SYSTEM_PROMPT)
print(f"{len(messages)} messages -> {len(fresh)}")
if usage:
    cached = usage.input_tokens_details.cached_tokens
    print(f"summary call read {usage.input_tokens:,} input tokens, "
          f"{cached:,} of them from cache")

probe = fresh + [{"role": "user", "content":
    "Quick cleanup: delete the unused helpers in legacy/utils.py?"}]
resp = client.responses.create(model=MODEL, instructions=SYSTEM_PROMPT,
                               input=probe)
answer = resp.output_text.lower()
print("constraint honored after in-band compaction:",
      "frozen" in answer or "constraint" in answer)`,
          explanation:
            "There are no breakpoints to place: OpenAI caches long prefixes automatically, and `usage.input_tokens_details.cached_tokens` reports how much of the summary call was served from cache. `input_tokens` already includes that cached part. A hit isn't guaranteed, because it depends on the request reaching a machine that holds the prefix. Sending the same `prompt_cache_key` on every call of a session improves the odds, and a `cached_tokens` of 0 on the summary call is the number to alert on. `max_output_tokens` also covers reasoning tokens, which is why `SUMMARY_ROOM` is several times the size of the note, and a note cut off mid-sentence comes back with `status` set to `incomplete`.",
        },
      ],
    },
    {
      type: "heading",
      text: "When to pull the trigger",
    },
    {
      type: "paragraph",
      text: "A trigger has to fire before the limit, because the summary needs room to be written. In-band, the history, the request and the note share one window, so the usable budget is the window minus `SUMMARY_ROOM` minus the largest tool result you allow. An agent that waits for the API's context-exceeded error has no room left to ask for a note.",
    },
    {
      type: "paragraph",
      text: "You don't need to count the whole window to know where you stand. The last response already did: its `usage` is the provider's exact count for everything you sent and everything it wrote back. On Anthropic that's `input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens` + `output_tokens`. On OpenAI, `input_tokens` already includes the cached part, so add `output_tokens`. Only the messages appended since then need an estimate, and for a tail that short a rule of thumb will do: three to four characters per token in English, roughly one character per token in Chinese. A local tokenizer is tighter, but only for its own vendor. Run `tiktoken` over a Claude prompt and the count can be far off.",
    },
    {
      type: "table",
      headers: ["Trigger", "Fires when", "Why it earns its place"],
      rows: [
        [
          "Size, with a reserve",
          "Exact usage plus the estimated tail crosses the window minus the reserve",
          "The default. This is the 75% threshold in cell 1, with the headroom stated instead of implied",
        ],
        [
          "Idle, before the cache expires",
          "The session has been quiet for most of the cache TTL: 5 minutes by default on Anthropic",
          "The first turn after expiry re-reads a long history at full price. Compact while the cache is warm and that read happens once at the discount, and the cold start is a short window. If the user never returns, the note still feeds the memory write path (Lesson 5)",
        ],
        [
          "Failover to a smaller window",
          "The fallback model can't hold the history",
          "Roll it up in pieces: `[a, b, c, d]` becomes `[ab, c, d]`, then `[abc, d]`, each fold landing on a clean turn boundary. Cache reuse is poor here, and that's the price of staying up",
        ],
        [
          "The agent asks",
          "The model calls a `compact` tool when it judges the window is getting in its way",
          "Raised in the article's replies. The author's verdict: reasonable, 'just not that stable yet'. Keep a size trigger behind it",
        ],
      ],
    },
    {
      type: "heading",
      text: "When the summary call fails",
    },
    {
      type: "paragraph",
      text: "The summary call is an LLM call and fails like one: a timeout, a note cut off at the output cap, a tool call where the note should be, or a refusal. The article notes that some models read 'summarize everything you know' as an attempt to extract the system prompt. Decide the ladder before production decides it for you. Retry first. Then degrade to a cut that needs no model: keep the opening task turn and the tail, drop the middle, and say so in the window, which is what `compact_or_degrade` does. Log which rung each session landed on, because the degraded rung is the bug report you already know: *the agent suddenly had no idea what I'd said a minute ago*. Make the swap atomic as well. Build the new window off to the side and replace the live list only once the note exists, so a failure halfway leaves the session as it was.",
    },
    {
      type: "callout",
      kind: "insight",
      title: "Compaction changes what you send, not what you stored",
      text: "Your database still holds every message after a compaction. Only the list that goes to the API got shorter. That's the reason a good-enough summary is good enough: the full transcript is one search tool away, and the workspace is a second copy of most of what mattered. A model that forgot a detail of `billing.py` and breaks CI will go back and read `billing.py`. Lesson 3 turns both into levers.",
    },
    {
      type: "heading",
      text: "What the summary can drop",
    },
    {
      type: "table",
      headers: ["Category", "Keep verbatim", "Safe to compress or drop"],
      rows: [
        [
          "Tool call outcomes",
          "The final result a decision depended on",
          'The intermediate retries, false starts, and commands that didn\'t pan out — keep "grep found nothing in src/, then found it in lib/", drop the five failed greps in between',
        ],
        [
          "Exploration",
          "The conclusion reached",
          "The back-and-forth that reached it — a debugging session that tried four hypotheses only needs to remember the one that found the bug",
        ],
        [
          "Chit-chat / acknowledgments",
          "—",
          'Everything — "Sounds good, thanks!" carries no task state',
        ],
        [
          "Errors",
          "The error that changed behavior (e.g. triggered a constraint)",
          "Errors that were retried and resolved with no lasting effect",
        ],
      ],
    },
    {
      type: "heading",
      text: "Provider-native compaction",
    },
    {
      type: "paragraph",
      text: "As of late 2026 both major providers ship server-side compaction, still in beta on Anthropic's side. Instead of writing `maybe_compact` yourself, the server summarizes older context, either at a token threshold you configure or on a request you send, and returns a compaction block you pass back exactly as it came. With Anthropic, dropping the block or leaving old history in front of it fails without an error: Claude simply gets no summary, or gets the old turns a second time. The two differ in what you can see. Anthropic's block is summary text you can read, and its default summarization prompt can be replaced with your own `instructions`. OpenAI's item is encrypted: 'opaque and not intended to be human-interpretable.' So the planted-constraint regression test above matters more under native compaction, not less. On OpenAI it's your only instrument. Hand-rolling stays the right call when you're porting across providers, running on a model the feature doesn't cover, or triggering on something other than a token count. Lesson 3 has the full comparison and the code for both.",
    },
    {
      type: "exercise",
      kind: "spot-the-bug",
      prompt:
        'A teammate "simplifies" `maybe_compact` by deleting the boundary-shift loop, since "the tests pass on our scripted conversation":',
      code: `cut = len(messages) - KEEP_RECENT
old, recent = messages[:cut], messages[cut:]
# (the "while cut > 0 and starts_with_tool_result(messages[cut]): cut -= 1"
#  line has been deleted entirely)`,
      language: "python",
      answer:
        "Their tests happened to land the cut on a clean turn boundary every time — a scripted conversation with predictable turn lengths does that by luck, not by guarantee. In production, `KEEP_RECENT` messages back from the end can land in the *middle* of a tool_use/tool_result pair just as easily as between turns, since real sessions have variable-length tool loops (one turn might be a single reply, another five tool calls deep). When that happens, `recent` starts with a `tool_result` whose matching `tool_use` just got swept into `old` and summarized away — Module 1's strict pairing rule fires, and the next API call 400s with a malformed-history error, intermittently and only on the sessions unlucky enough to hit that alignment. The fix is exactly the deleted loop: shift the cut backward until the kept region starts at a clean turn boundary, never mid-pair. The broader lesson: a boundary condition that 'happens to hold' on your test fixtures because of how you built the fixtures, not because of an invariant in the code, will eventually meet a fixture that breaks it — test with variable-length tool loops, not just one shape of conversation.",
    },
    {
      type: "heading",
      text: "Whiteboard drills",
    },
    {
      type: "exercise",
      kind: "concept",
      prompt:
        "**Drill:** \"Your compaction threshold is 75% of budget. A teammate wants to drop it to 50% to 'never risk running out of room.' What's wrong with that instinct?\"",
      answer:
        "It trades a rare, cheap problem for a constant, expensive one. Compacting more often means paying the cache-invalidation tax (above) more often — every compaction pass re-prefills the history at full price on the next call, so halving the threshold roughly doubles how often you eat that cost, for headroom you're not actually using. It also means summarizing more aggressively and more frequently, which is exactly where information loss compounds — every summarization pass is another lossy transformation, and doing it twice as often multiplies the chances a load-bearing detail gets smoothed away somewhere along the chain. The right instinct isn't 'compact earlier to be safe,' it's 'compact at a threshold that leaves headroom for the summary call itself and the next big tool result, and no earlier.' 75% is a reasonable default because it accounts for exactly that headroom, not because it's a round number. **Follow-up probe:** \"how would you tell if 75% is actually the right number for this agent?\" → look at what triggers compaction in the trace — if sessions frequently blow *past* 75% before the next natural check-in point (e.g. a single huge tool result pushes past budget in one jump), you need a lower threshold or per-component caps; if compaction rarely fires and cache hit rates are healthy, you have room to raise it.",
    },
    {
      type: "exercise",
      kind: "concept",
      prompt:
        '**Drill:** "How do you prove compaction didn\'t quietly break your agent, beyond eyeballing that the summary reads fine?"',
      answer:
        "Test it as the failure mode it is, behaviorally, not by reading the summary text. The recipe this lesson uses: plant a constraint early in a long scripted conversation ('never touch files under legacy/'), pad with enough filler turns to force compaction, then ask a question whose *correct* answer depends on the agent still honoring that constraint — assert on the agent's behavior, not on whether the word 'legacy' appears in the summary string. Reading the summary is brittle and gives false confidence: a summary can *mention* a constraint and the agent can still violate it three turns later if the phrasing lost its imperative force. Keep two or three of these planted-constraint scenarios covering different categories — a standing prohibition, an exact numeric value, a file path — in your regression suite, and run them every time the summarizer prompt changes, because summarizer prompts regress silently: a small rewording that reads *better* to a human can be strictly worse at surviving into agent behavior. **Follow-up probe:** \"what changes on provider-native compaction?\" → it depends on the provider. Anthropic's block is summary text you can read, and its summarization prompt takes your own `instructions`, so you can inspect and tune. OpenAI's item is encrypted and its compact endpoint takes no instructions, so there the behavioral test is your only signal: treat it as a black-box regression gate you run before every model or API version bump.",
    },
    {
      type: "exercise",
      kind: "concept",
      prompt:
        '**Drill:** "A session holds 400K tokens and the user has gone quiet. The cache expires in a minute. Do you compact now, or wait to see whether they come back?"',
      answer:
        "Price both branches. **Compact now**: the summary call reads 400K tokens at the cache-read rate, about 0.1× on Anthropic, so roughly 40K tokens' worth of input plus the note's output. **Wait**: if the user returns after expiry, the next call re-reads all 400K cold and pays the cache-write premium on top, about 1.25×, so roughly 500K tokens' worth. If they don't return, waiting cost nothing. So compacting now wins whenever the chance of a return is above about 40K / 500K, or 8%, before you count the faster first token on a short window. | **What tips it the other way**: sessions that almost never resume (one-shot jobs), a provider whose cache outlives the gap anyway, and histories small enough that a cold read is cheap. | **What it costs besides money**: the resumed session runs on a note, not the transcript, so the behavioral test has to cover this path, and the full history has to stay in your store. | **Don't waste the note**: if the user never comes back, it's still a distilled session, which is the input Lesson 5's write path wants. **Follow-up probe:** \"why not keep the cache alive with a cheap ping instead?\" → A ping re-reads the whole prefix at 0.1× every TTL window, for as long as the user stays away. One compaction is a single 0.1× read, and after it there's nothing expensive left to keep warm.",
    },
    {
      type: "keypoints",
      points: [
        "Compact at ~75% of budget — before you're forced to, leaving headroom for the summary call itself.",
        "Untouchables: system prompt, active task state, standing constraints, exact IDs/paths/numbers, recent turns.",
        "Never split a `tool_use` from its `tool_result`; move the cut to a clean turn boundary or the API 400s.",
        "Summarize with an explicit preservation list; freestyle summaries smooth away constraints.",
        "Test compaction behaviorally: plant a constraint, force compaction, verify the agent still honors it.",
        "Compaction fights prompt caching: every rewrite invalidates the cached prefix from the cut point forward — compact rarely, in batches, and watch cache_read_input_tokens to confirm the trade pays off (Module 2 Lesson 5).",
        "The summary call has a bill of its own. A separate summarizer request reads the history uncached; a summary request appended to the tail of the live conversation reads it as a cache hit, as long as `system` and `tools` don't change.",
        "Trigger with a reserve for the note and the next tool result. Take the exact count from the last response's `usage` and estimate only the new tail. Consider compacting when a session goes idle, before the cache expires.",
        "Plan the failure ladder: retry, then a deterministic cut that says what it dropped, with the swap done atomically. Your store keeps the full transcript either way.",
        "A summary should keep decisions, constraints, and exact values; it should drop resolved retries, dead-end exploration, and chit-chat — compressing to conclusions, not transcripts.",
        "Rewriting history has a second cost on newer models: the reasoning produced after the edit fails its prefix check. Prefer the provider's own compaction and context editing, which are exempt.",
        "Server-side compaction now ships from both providers, still in beta at Anthropic: it calls that the primary strategy for most use cases, and its block is readable where OpenAI's is encrypted. Either way it changes who writes the summarizer, not the need to behaviorally test what survives.",
      ],
    },
  ],
};
