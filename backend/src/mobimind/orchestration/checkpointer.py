from __future__ import annotations

try:
    from langgraph.checkpoint.memory import MemorySaver
except ImportError:
    MemorySaver = None


def create_workflow_checkpointer():
    if MemorySaver is None:
        return None
    return MemorySaver()