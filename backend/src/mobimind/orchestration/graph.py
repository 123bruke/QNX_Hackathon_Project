from __future__ import annotations

from langgraph.graph import END, START, StateGraph

from mobimind.orchestration.checkpointer import create_workflow_checkpointer
from mobimind.orchestration.routing import route_next
from mobimind.orchestration.state import WorkflowState


class MobiMindWorkflowGraph:
    def __init__(self, orchestrator) -> None:
        self.orchestrator = orchestrator
        self.compiled = self._build().compile(
            checkpointer=create_workflow_checkpointer()
        )

    def _build(self):
        graph = StateGraph(WorkflowState)

        def validate(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            result = self.orchestrator.start(task_id)
            return dict(result)

        def energy(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            self.orchestrator.energy_manager.update()
            return dict(self.orchestrator.status(task_id))

        def detecting(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            return dict(self.orchestrator.tick(task_id))

        def localizing(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            return dict(self.orchestrator.tick(task_id))

        def navigating(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            return dict(self.orchestrator.tick(task_id))

        def manipulating(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            return dict(self.orchestrator.tick(task_id))

        def verifying(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            return dict(self.orchestrator.tick(task_id))

        def recover(state: WorkflowState) -> WorkflowState:
            task_id = str(state["taskId"])
            return dict(self.orchestrator.recover(
                task_id,
                str(state.get("errorCode") or "object_not_found"),
            ))

        graph.add_node("validate", validate)
        graph.add_node("energy", energy)
        graph.add_node("detecting", detecting)
        graph.add_node("localizing", localizing)
        graph.add_node("navigating", navigating)
        graph.add_node("manipulating", manipulating)
        graph.add_node("verifying", verifying)
        graph.add_node("recover", recover)
        graph.add_edge(START, "validate")
        for node_name in (
            "validate",
            "energy",
            "detecting",
            "localizing",
            "navigating",
            "manipulating",
            "verifying",
            "recover",
        ):
            graph.add_conditional_edges(
                node_name,
                route_next,
                {
                    "END": END,
                    "validate": "validate",
                    "energy": "energy",
                    "detecting": "detecting",
                    "localizing": "localizing",
                    "navigating": "navigating",
                    "manipulating": "manipulating",
                    "verifying": "verifying",
                    "recover": "recover",
                },
            )
        return graph

    def invoke(self, task_id: str) -> WorkflowState:
        initial: WorkflowState = {
            "taskId": task_id,
            "stage": "VALIDATING",
            "status": "RUNNING",
            "progress": 0,
            "message": "LangGraph workflow started.",
            "errorCode": None,
            "retries": 0,
            "elapsedMs": 0.0,
        }
        return dict(self.compiled.invoke(
            initial,
            config={"configurable": {"thread_id": task_id}},
        ))