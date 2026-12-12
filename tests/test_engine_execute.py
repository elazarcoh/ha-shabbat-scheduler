"""Execution through Home Assistant's own service machinery.

v1's engine branched on a closed set of domains (`Action.ON/OFF/CUSTOM`
resolving through `plan_calls`). v2's `Rule.action` is any
"domain.service" string, dispatched through `async_call_from_config` -
the same machinery HA's own scripts and automations use. These tests
prove that path, not the v1 climate-shaped one that test_engine.py still
covers pending its own rewrite.
"""

from datetime import time
from unittest.mock import patch

from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.shabbat_scheduler.engine import ShabbatEngine
from custom_components.shabbat_scheduler.models import Rule
from custom_components.shabbat_scheduler.store import RuleStore


async def _engine(hass):
    store = RuleStore(hass)
    await store.async_load()
    return ShabbatEngine(hass, store)


async def test_a_rule_calls_its_action(hass, test_booleans):
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on",
        target={"entity_id": ["input_boolean.salon"]},
    )
    results = await engine.async_apply_rule(rule)

    assert hass.states.get("input_boolean.salon").state == "on"
    assert [r["outcome"] for r in results] == ["called"]
    assert results[0]["action"] == "input_boolean.turn_on"


async def test_any_domain_works_not_just_climate_and_switches(hass):
    """v1 returned "unsupported domain" for everything but four domains."""
    engine = await _engine(hass)
    calls = async_mock_service(hass, "notify", "persistent_notification")
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="notify.persistent_notification",
        data={"message": "Shabbat shalom"},
    )
    results = await engine.async_apply_rule(rule)

    assert len(calls) == 1
    assert calls[0].data["message"] == "Shabbat shalom"
    assert results[0]["outcome"] == "called"


async def test_the_climate_shim_sends_two_calls(hass):
    engine = await _engine(hass)
    mode = async_mock_service(hass, "climate", "set_hvac_mode")
    temp = async_mock_service(hass, "climate", "set_temperature")
    # A real target entity: this test is about the shim splitting one
    # action into two calls, not about the unknown-target check (Plan-2
    # Gap B), which would otherwise report both calls failed.
    hass.states.async_set("climate.salon", "off")
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="climate.set_temperature",
        target={"entity_id": ["climate.salon"]},
        data={"temperature": 26, "hvac_mode": "cool"},
    )
    results = await engine.async_apply_rule(rule)

    assert len(mode) == 1 and len(temp) == 1
    assert "hvac_mode" not in temp[0].data
    assert [r["outcome"] for r in results] == ["called", "called"]


async def test_a_failing_call_is_reported_not_swallowed(hass):
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="nonexistent.service",
    )
    # RETRY_ATTEMPTS x RETRY_DELAY_SECONDS is a genuine 60s of real sleep
    # between the 3 attempts; patched out so the failure path is still
    # exercised without slowing the suite down.
    with patch("custom_components.shabbat_scheduler.engine.asyncio.sleep"):
        results = await engine.async_apply_rule(rule)

    assert results[0]["outcome"] == "failed"
    assert results[0]["error"]


async def test_a_final_failure_notifies_because_a_rule_that_does_not_fire_must_say_why(
    hass,
):
    """last_run is a passive attribute nobody polls, and a log line is
    invisible on a headless instance during Shabbat - the one scenario this
    integration exists for. The household must be TOLD, not merely have
    the failure recorded somewhere queryable."""
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        name="Havdalah lights",
        action="nonexistent.service",
        target={"entity_id": ["light.does_not_exist"]},
    )
    with patch("custom_components.shabbat_scheduler.engine.asyncio.sleep"):
        await engine.async_apply_rule(rule)

    notifications = hass.data.get("persistent_notification", {})
    assert notifications, "expected a persistent_notification on final failure"
    message = next(iter(notifications.values()))["message"]
    assert "Havdalah lights" in message
    assert "nonexistent.service" in message


async def test_a_successful_call_creates_no_notification(hass, test_booleans):
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on",
        target={"entity_id": ["input_boolean.salon"]},
    )
    await engine.async_apply_rule(rule)

    assert not hass.data.get("persistent_notification")


async def test_the_call_carries_our_context_so_changes_attribute_to_us(
    hass, test_booleans
):
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on",
        target={"entity_id": ["input_boolean.salon"]},
    )
    await engine.async_apply_rule(rule)

    state = hass.states.get("input_boolean.salon")
    assert engine.is_our_context(state.context)


async def test_simulate_calls_nothing(hass, test_booleans):
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on",
        target={"entity_id": ["input_boolean.salon"]},
    )
    results = await engine.async_apply_rule(rule, simulate=True)

    assert hass.states.get("input_boolean.salon").state == "off"
    assert results[0]["outcome"] == "would_call"


async def test_simulate_surfaces_a_value_the_target_would_refuse(hass):
    """The real bug this exists for: a rule re-targeted (via the card) to

    an entity whose live `fan_modes` do not include the authored value.
    Simulating it must say so, without ever calling `climate.set_fan_mode`
    for real - proven here by there being no mock service registered for
    it at all, so a real call would error the test itself.
    """
    engine = await _engine(hass)
    hass.states.async_set(
        "climate.living_room", "cool", {"fan_modes": ["auto", "quiet"]},
    )
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="climate.set_fan_mode",
        target={"entity_id": ["climate.living_room"]},
        data={"fan_mode": "silent"},
    )
    results = await engine.async_apply_rule(rule, simulate=True)

    assert results[0]["outcome"] == "would_call"
    assert "climate.living_room" in results[0]["invalid_data"][0]
    assert "silent" in results[0]["invalid_data"][0]


async def test_a_real_failing_call_does_not_carry_the_redundant_diagnostic(hass):
    """A REAL call that fails gets its own `error`, verbatim from Home

    Assistant - `invalid_data` is simulate-only so the household is not
    told the same thing twice in two different sentences (see the comment
    in engine.py's `_call`).
    """
    engine = await _engine(hass)
    hass.states.async_set(
        "climate.living_room", "cool", {"fan_modes": ["auto", "quiet"]},
    )
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="climate.set_fan_mode",
        target={"entity_id": ["climate.living_room"]},
        data={"fan_mode": "silent"},
    )
    with patch("custom_components.shabbat_scheduler.engine.asyncio.sleep"):
        results = await engine.async_apply_rule(rule)

    assert results[0]["outcome"] == "failed"
    assert "invalid_data" not in results[0]


# --- an action only acts on the entities it takes ------------------------


def _takes(hass, action, domains):
    from homeassistant.helpers.service import async_set_service_schema

    domain, service = action.split(".")
    calls = async_mock_service(hass, domain, service)
    async_set_service_schema(
        hass, domain, service, {"fields": {}, "target": {"entity": [{"domain": domains}]}})
    return calls


async def test_an_entity_the_action_cannot_take_is_a_failure_not_a_call(hass):
    """The kids' sleep step: input_boolean.turn_on on a switch did nothing."""
    engine = await _engine(hass)
    _takes(hass, "input_boolean.turn_on", ["input_boolean"])
    _takes(hass, "switch.turn_on", ["switch"])
    hass.states.async_set("switch.slp", "off")
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on", target={"entity_id": ["switch.slp"]},
    )
    [result] = await engine.async_apply_rule(rule)

    assert result["outcome"] == "failed"
    assert result["error"] == (
        "input_boolean.turn_on can't act on switch.slp (it takes input_boolean entities); "
        "use switch.turn_on")
    assert "wrong_targets" not in result
    assert "no_live_targets" not in result


async def test_a_partly_wrong_target_is_called_and_names_what_it_skipped(hass):
    engine = await _engine(hass)
    _takes(hass, "input_boolean.turn_on", ["input_boolean"])
    hass.states.async_set("switch.slp", "off")
    hass.states.async_set("input_boolean.salon", "off")
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on",
        target={"entity_id": ["input_boolean.salon", "switch.slp"]},
    )
    [result] = await engine.async_apply_rule(rule)

    assert result["outcome"] == "called"
    assert result["wrong_targets"] == [
        "input_boolean.turn_on can't act on switch.slp (it takes input_boolean entities)"]


async def test_simulate_names_an_entity_the_action_cannot_take(hass):
    engine = await _engine(hass)
    calls = _takes(hass, "input_boolean.turn_on", ["input_boolean"])
    hass.states.async_set("switch.slp", "off")
    rule = Rule(
        id="r", profile=1, day="1", time=time(11, 0),
        action="input_boolean.turn_on", target={"entity_id": ["switch.slp"]},
    )
    [result] = await engine.async_apply_rule(rule, simulate=True)

    assert calls == []
    assert result["outcome"] == "would_call"
    assert "can't act on switch.slp" in result["wrong_targets"][0]
    assert "no_live_targets" not in result


def test_the_outcome_keeps_the_reasons_an_action_skipped_an_entity():
    from datetime import UTC, datetime

    from custom_components.shabbat_scheduler.engine import build_outcome, outcome_from_results

    at = datetime(2026, 11, 13, 16, 0, tzinfo=UTC)
    reason = "input_boolean.turn_on can't act on switch.slp"
    record = outcome_from_results(
        [{"outcome": "called", "wrong_targets": [reason]},
         {"outcome": "called", "wrong_targets": [reason]}], at)
    assert record["wrong_targets"] == [reason]
    assert "wrong_targets" not in build_outcome("called", at)


async def test_simulate_surfaces_a_key_the_action_does_not_take(hass):
    """Issue #3: `night` rode on climate.set_temperature and HA refused it.

    Rules saved before the save-time check existed can still carry such a
    key, so the ▶ test has to say so too - again without calling anything.
    """
    from homeassistant.setup import async_setup_component

    assert await async_setup_component(hass, "climate", {})
    engine = await _engine(hass)
    rule = Rule(
        id="r", profile=1, day="erev", time=time(21, 0),
        action="climate.set_temperature",
        target={"entity_id": ["climate.kids"]},
        data={"hvac_mode": "heat", "temperature": 22, "night": True},
    )
    results = await engine.async_apply_rule(rule, simulate=True)

    temperature = [r for r in results if r["action"] == "climate.set_temperature"]
    assert any("night" in p for p in temperature[0]["invalid_data"])
    assert all("invalid_data" not in r for r in results if r is not temperature[0])
