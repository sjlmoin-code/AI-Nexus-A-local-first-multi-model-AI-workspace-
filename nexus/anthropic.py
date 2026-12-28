"""Decode Anthropic Messages events without retaining private content blocks."""
from __future__ import annotations


class ClaudeStreamError(ValueError):
    """Displayable errors must not contain material from upstream events."""


def _counts(usage):
    """Convert disjoint Messages counts to the ledger's inclusive input total."""
    def count(value):
        if type(value) is not int or not 0 <= value <= 1_000_000_000:
            raise ValueError
        return value

    try:
        fresh = count(usage.get("input_tokens"))
        read = count(usage.get("cache_read_input_tokens", 0))
        creation = usage.get("cache_creation")
        hour = 0
        if creation is None:
            written = count(usage.get("cache_creation_input_tokens", 0))
        elif isinstance(creation, dict):
            hour = count(creation.get("ephemeral_1h_input_tokens", 0))
            short = count(creation.get("ephemeral_5m_input_tokens", 0))
            written = count(usage.get("cache_creation_input_tokens", hour + short))
            if hour > written or ("ephemeral_5m_input_tokens" in creation and short + hour != written):
                return {}
        else:
            return {}
        return dict(input_tokens=count(fresh + read + written), cached_input_tokens=read,
                    cache_write_input_tokens=written, cache_write_1h_tokens=hour,
                    output_tokens=count(usage.get("output_tokens")))
    except ValueError:
        # A reply can be valid even when the vendor's bill remains unknown.
        return {}


class ClaudeStream:
    def __init__(self):
        self.started = self.stopped = self.done = False
        self.blocks = {}
        self.counts = {}

    def feed(self, event, usage):
        typ = event.get("type")
        if typ == "message_start":
            if self.started:
                raise ClaudeStreamError("Claude 消息重复开始，未采纳")
            self.started = True
            self.counts.update(event["message"].get("usage") or {})
            # message_start includes only the output generated so far.
            self.counts.pop("output_tokens", None)
        elif typ == "content_block_start":
            block = event["content_block"]
            kind = block.get("type")
            if kind in ("tool_use", "server_tool_use", "mcp_tool_use"):
                raise ClaudeStreamError("Claude 要求调用工具，未执行")
            self.blocks[event["index"]] = kind
            if kind == "text":
                return block.get("text", "")
        elif typ == "content_block_delta":
            delta = event["delta"]
            if self.blocks.get(event["index"]) == "text" and delta.get("type") == "text_delta":
                return delta.get("text", "")
        elif typ == "content_block_stop":
            self.blocks.pop(event["index"], None)
        elif typ == "message_delta":
            reason = event["delta"].get("stop_reason")
            if reason is not None:
                if reason not in ("end_turn", "stop_sequence"):
                    raise ClaudeStreamError("Claude 输出被截断、拒绝或要求调用工具，未采纳")
                self.stopped = True
            # Final output usage is cumulative, not an increment.
            self.counts.update(event.get("usage") or {})
        elif typ == "message_stop":
            if not self.started or self.blocks or not self.stopped:
                raise ClaudeStreamError("Claude 响应流不完整，未采纳")
            usage.update(_counts(self.counts))
            self.done = True
        # Includes ping, thinking_delta, signatures and future non-text events.
        return ""
