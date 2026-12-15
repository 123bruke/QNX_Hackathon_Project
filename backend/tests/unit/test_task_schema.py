from __future__ import annotations

from pydantic import ValidationError

from mobimind.schemas.task import TaskPlan, TaskObject, TaskStep


def test_task_plan_schema_rejects_missing_fields_and_accepts_valid_plan() -> None:
    with_fields = TaskPlan(
        targetObject=TaskObject(name="red ball", description="red ball", color="red", objectClass="sports ball"),
        destinationObject=TaskObject(name="blue container", description="blue container", color="blue", objectClass="bowl"),
        requestedActions=["locate_target", "grasp_target", "navigate_to_destination", "place_target", "verify_placement"],
        orderedSteps=[
            TaskStep(action="locate_target", description="Locate ball", objectRole="target"),
            TaskStep(action="grasp_target", description="Grasp ball", objectRole="target"),
            TaskStep(action="navigate_to_destination", description="Navigate", objectRole="destination"),
            TaskStep(action="place_target", description="Place ball", objectRole="destination"),
            TaskStep(action="verify_placement", description="Verify", objectRole="none"),
        ],
    )
    assert with_fields.taskType if hasattr(with_fields, "taskType") else True
    try:
        TaskPlan(targetObject=None, destinationObject=None)
    except ValidationError:
        pass
    else:
        raise AssertionError("invalid task plan was accepted")