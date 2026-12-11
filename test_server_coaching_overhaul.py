import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

os.environ.setdefault("OPENAI_API_KEY", "test-key")
os.environ.pop("LOGIN_USERNAME", None)
os.environ.pop("LOGIN_PASSWORD", None)
os.environ["DEMO_LOGIN_USERNAME"] = "test-user"
os.environ["DEMO_LOGIN_PASSWORD"] = "test-password"

import server
from attunement_insight_backend import reflection_guide


def make_generation_payload() -> str:
    return json.dumps(
        {
            "scenarioData": {
                "scenario_id": "Generated Mindfulness",
                "title": "Generated Mindfulness",
                "specialty": "Core Wellbeing",
                "setting": "Reflective journal session",
                "difficulty": "Beginner",
                "coach_profile": {
                    "name": "Reflection Coach",
                    "age": "",
                    "gender": "",
                    "occupation": "Reflective coaching guide",
                },
                "coaching_concept": "Mindfulness",
                "opening_statement": "What is one moment today where a mindful pause could help?",
                "dialogue_instructions": [
                    "You are the life coach guiding the client.",
                    "Ask one focused question at a time.",
                ],
                "concept_details": {
                    "concept_summary": "Mindfulness means present-moment awareness with less judgment."
                },
                "prior_experience_notes": [],
                "current_practices": [],
                "avoidances": [],
                "support_context": [],
                "reflection_context": {},
                "coach_notes": {},
                "target_concept": "Mindfulness",
                "client_reflection_goals": [
                    "Explain mindfulness in their own words",
                    "Name one realistic mindful pause",
                ],
                "evaluation_id": "ignored_by_normalizer",
                "response_rules": [],
                "fallback_response": "What is one specific moment you can reflect on?",
                "replay_variation": {
                    "enabled": False,
                    "selection_mode": "deterministic_by_session",
                    "variants": [],
                },
            },
            "evaluationData": {
                "evaluation_id": "Evaluation Mindfulness",
                "title": "Generated Mindfulness Evaluation",
                "description": "Concept-understanding evaluation.",
                "specialty": "Core Wellbeing",
                "max_points": 4,
                "sections": [
                    {
                        "section_id": "Concept Understanding",
                        "title": "Concept Understanding",
                        "max_points": 4,
                        "items": [
                            {
                                "item_id": "Own Words",
                                "title": "Explains the concept in their own words",
                                "max_points": 2,
                                "minimum_matches": 1,
                                "scoring_keywords": ["present", "notice"],
                            }
                        ],
                    }
                ],
            },
        }
    )


class CoachingOverhaulTests(unittest.TestCase):
    def setUp(self) -> None:
        server.AUTH_SESSION_STORE.clear()
        server.SESSION_STORE.clear()

    def authenticated_username(self) -> str:
        return "test-user"

    def test_clean_break_routes_and_bundled_scenarios(self) -> None:
        route_paths = {route.path for route in server.app.routes}
        self.assertNotIn("/cases", route_paths)
        self.assertNotIn("/cases/{scenario_id}", route_paths)
        self.assertNotIn("/chat", route_paths)
        self.assertIn("/scenarios", route_paths)
        self.assertIn("/scenarios/{scenario_id}", route_paths)
        self.assertIn("/evaluations/{evaluation_id}", route_paths)
        self.assertIn("/coach-chat", route_paths)
        self.assertIn("/realtime/coach-session", route_paths)
        self.assertIn("/client-config", route_paths)

        scenarios = server.list_approved_scenario_summaries()
        self.assertGreaterEqual(len(scenarios), 7)
        self.assertTrue(any(item["scenario_id"] == "mindful_pause_001" for item in scenarios))

        scenario = server.load_scenario_by_id("mindful_pause_001")
        self.assertEqual(scenario["coaching_concept"], "Mindfulness")
        self.assertIn("Reflection Coach", scenario["coach_profile"]["name"])

        evaluation = server.load_evaluation_by_id("evaluation_mindful_pause_001")
        self.assertEqual(evaluation["sections"][0]["title"], "Concept Understanding")
        for summary in scenarios:
            scenario_evaluation_id = summary.get("evaluation_id")
            if not scenario_evaluation_id:
                continue

            scenario_evaluation = server.load_evaluation_by_id(scenario_evaluation_id)
            reflection_sections = [
                section
                for section in scenario_evaluation["sections"]
                if section["section_id"] == "reflection_quality"
                or section["title"] == "Reflection Quality"
            ]
            self.assertTrue(reflection_sections, scenario_evaluation_id)
            self.assertGreaterEqual(reflection_sections[0]["max_points"], 6, scenario_evaluation_id)

    def test_client_config_exposes_non_secret_runtime_constraints(self) -> None:
        payload = server.build_client_config()

        self.assertEqual(payload["version"], 1)
        self.assertEqual(
            payload["supportingMaterials"]["maxFiles"],
            server.SUPPORTING_MATERIAL_MAX_FILES,
        )
        self.assertEqual(
            payload["supportingMaterials"]["maxFileSizeBytes"],
            server.SUPPORTING_MATERIAL_MAX_FILE_SIZE_BYTES,
        )
        self.assertEqual(
            payload["supportingMaterials"]["maxTotalBytes"],
            server.SUPPORTING_MATERIAL_MAX_TOTAL_BYTES,
        )
        self.assertIn("pdf", payload["supportingMaterials"]["extensionGroups"])
        self.assertIn("pdf", payload["supportingMaterials"]["extensionGroups"]["pdf"])
        self.assertIn("reference_material", payload["evidenceReview"]["sourceTypeOptions"])
        self.assertEqual(payload["evidenceReview"]["validationStates"]["accepted"], server.VALIDATION_ACCEPTED)
        self.assertEqual(
            payload["reflectionGuide"]["statuses"][0],
            {
                "key": "met",
                "statusLabel": "Met",
                "statusClass": "status-met",
                "clientLabel": "Covered",
                "rank": 2,
            },
        )

    def test_login_env_supports_plain_names_and_legacy_aliases(self) -> None:
        with patch.dict(
            os.environ,
            {
                "LOGIN_USERNAME": "plain-user",
                "LOGIN_PASSWORD": " plain-password \n",
                "DEMO_LOGIN_USERNAME": "legacy-user",
                "DEMO_LOGIN_PASSWORD": "legacy-password",
            },
        ):
            self.assertEqual(server.get_login_username(), "plain-user")
            self.assertEqual(server.get_login_password(), "plain-password")
            self.assertTrue(server.is_login_configured())

        with patch.dict(os.environ, {}, clear=True):
            os.environ["DEMO_LOGIN_USERNAME"] = "legacy-user"
            os.environ["DEMO_LOGIN_PASSWORD"] = "legacy-password"
            self.assertEqual(server.get_login_username(), "legacy-user")
            self.assertEqual(server.get_login_password(), "legacy-password")
            self.assertTrue(server.is_login_configured())

    def test_relationship_wellbeing_bundles_are_client_ready(self) -> None:
        bundle_expectations = {
            "listening_before_responding_001": "evaluation_listening_before_responding_001",
            "repair_after_conflict_001": "evaluation_repair_after_conflict_001",
        }

        for scenario_id, evaluation_id in bundle_expectations.items():
            scenario = server.load_scenario_by_id(scenario_id)
            evaluation = server.load_evaluation_by_id(evaluation_id)

            self.assertEqual(scenario["specialty"], "Relationship Wellbeing")
            self.assertEqual(scenario["evaluation_id"], evaluation_id)
            self.assertEqual(evaluation["specialty"], "Relationship Wellbeing")
            self.assertEqual(evaluation["max_points"], 10)
            self.assertTrue(server.is_scenario_approved_for_clients(scenario))
            self.assertGreaterEqual(len(scenario["client_reflection_goals"]), 4)
            self.assertEqual(len(evaluation["sections"]), 2)
            self.assertTrue(
                any("relationship" in item.lower() for item in scenario["client_reflection_goals"])
                or "relationship" in scenario["specialty"].lower()
            )

    def test_bundled_content_has_no_retired_clinical_content(self) -> None:
        forbidden_terms = {
            "migraine",
            "heart failure",
            "dyspnea",
            "coach avatar",
        }
        for directory in (server.SCENARIOS_DIR, server.EVALUATIONS_DIR):
            for path in directory.glob("*.json"):
                text = path.read_text(encoding="utf-8").lower()
                for term in forbidden_terms:
                    self.assertNotIn(term, text, f"{term!r} found in {path}")

    def test_session_context_and_coach_prompt_keep_roles_straight(self) -> None:
        scenario = server.load_scenario_by_id("mindful_pause_001")
        resolved, session_state = server.resolve_scenario_for_session(
            "coaching_session",
            scenario_id="mindful_pause_001",
            scenario_data=scenario,
        )
        context = session_state["prebrief_context"]
        self.assertEqual(context["coach_name"], "Reflection Coach")
        self.assertEqual(context["coaching_concept"], "Mindfulness")

        instructions = server.build_coach_instructions(scenario, [])
        self.assertIn("reflective life coach", instructions)
        self.assertIn("human user is the client", server.build_scenario_generation_prompt(
            server.AdminScenarioGenerationRequest(
                scenario_description="Mindfulness reflection",
                client_reflection_goals=["Explain mindfulness"],
                target_concept="Mindfulness",
            )
        ))
        self.assertNotIn("simulated clinical roleplay", instructions)

    def test_realtime_max_output_tokens_accepts_inf_and_positive_integer(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(server.get_realtime_max_output_tokens(), 1024)

        with patch.dict(os.environ, {"REALTIME_MAX_OUTPUT_TOKENS": "inf"}):
            self.assertEqual(server.get_realtime_max_output_tokens(), "inf")

        with patch.dict(os.environ, {"REALTIME_MAX_OUTPUT_TOKENS": "900"}):
            self.assertEqual(server.get_realtime_max_output_tokens(), 900)

        for invalid_value in ("", "0", "-5", "not-a-number"):
            with patch.dict(os.environ, {"REALTIME_MAX_OUTPUT_TOKENS": invalid_value}):
                self.assertEqual(server.get_realtime_max_output_tokens(), 1024)

    def test_realtime_session_uses_resolved_max_output_tokens(self) -> None:
        fake_client_secret_response = SimpleNamespace(
            value="realtime-secret",
            expires_at=123456,
            session=SimpleNamespace(
                model=server.REALTIME_MODEL,
                audio=SimpleNamespace(output=SimpleNamespace(voice="sage")),
            ),
        )

        with patch.object(server, "REALTIME_MAX_OUTPUT_TOKENS", "inf"), patch.object(
            server.client.realtime.client_secrets,
            "create",
            return_value=fake_client_secret_response,
        ) as create_mock:
            response = server.create_realtime_session(
                server.RealtimeSessionRequest(
                    session_id="voice_session",
                    scenario_id="mindful_pause_001",
                    client_transport="webrtc",
                    connection_attempt_id="voice_attempt_1",
                    history=[
                        server.TranscriptMessage(role="client", text="I am trying to pause before reacting."),
                        server.TranscriptMessage(role="coach", text="What helps you notice that pause?"),
                    ],
                ),
                username="test-user",
            )

        request_args = create_mock.call_args.kwargs
        expected_turn_detection = {
            "type": "semantic_vad",
            "eagerness": "low",
            "create_response": False,
            "interrupt_response": False,
        }
        self.assertEqual(request_args["session"]["max_output_tokens"], "inf")
        self.assertEqual(request_args["session"]["tracing"]["metadata"]["client_transport"], "webrtc")
        self.assertEqual(request_args["session"]["tracing"]["metadata"]["connection_attempt_id"], "voice_attempt_1")
        self.assertEqual(request_args["session"]["tracing"]["metadata"]["history_count"], "2")
        self.assertIn("PRIOR CONVERSATION TRANSCRIPT", request_args["session"]["instructions"])
        self.assertIn("Leave room for reflective pauses", request_args["session"]["instructions"])
        self.assertEqual(
            request_args["session"]["audio"]["input"]["turn_detection"],
            expected_turn_detection,
        )
        self.assertEqual(response["max_output_tokens"], "inf")
        self.assertEqual(response["client_secret"], "realtime-secret")
        self.assertEqual(response["transport"], "webrtc")
        self.assertEqual(response["control_plane"], "http")
        self.assertEqual(response["connection_attempt_id"], "voice_attempt_1")
        self.assertEqual(response["turn_detection"], expected_turn_detection)

    def test_coach_chat_uses_new_route_and_returns_reflection_payload(self) -> None:
        fake_response = SimpleNamespace(
            output_text="Let's stay with that moment. What did you notice in your body first?",
            id="response_123",
        )
        with patch.object(server.client.responses, "create", return_value=fake_response) as create_mock:
            reply, response_id = server.generate_coach_reply(
                message="I want to practice mindfulness.",
                scenario_data=server.load_scenario_by_id("mindful_pause_001"),
                history=[],
                username="test-user",
                session_id="chat_session",
            )

        self.assertEqual(response_id, "response_123")
        self.assertIn("notice", reply.lower())
        request_args = create_mock.call_args.kwargs
        self.assertEqual(request_args["metadata"]["surface"], "client_coach_chat")
        self.assertEqual(request_args["metadata"]["route"], "/coach-chat")
        self.assertEqual(request_args["max_output_tokens"], server.PATIENT_CHAT_MAX_OUTPUT_TOKENS)
        self.assertIn("life coach", request_args["instructions"])

    def test_coach_chat_route_keeps_internal_momentum_dataclass(self) -> None:
        fake_response = SimpleNamespace(
            output_text="Let's stay with the testing moment. What did you notice first?",
            id="response_route_123",
            status="completed",
        )

        with patch.object(server.client.responses, "create", return_value=fake_response):
            payload = server.chat(
                server.ChatRequest(
                    session_id="chat_route_momentum_session",
                    scenario_id="mindful_pause_001",
                    message="testing",
                    history=[],
                ),
                username=self.authenticated_username(),
            )

        self.assertEqual(payload["reply"], fake_response.output_text)
        self.assertEqual(payload["previous_response_id"], "response_route_123")
        self.assertIsInstance(payload["reflection_momentum"], dict)
        self.assertIn("label", payload["reflection_momentum"])

    def test_reflection_guide_module_builds_client_only_signature(self) -> None:
        history = [
            server.TranscriptMessage(role="coach", text="Name the worry."),
            server.TranscriptMessage(role="client", text=" I am worried about my job. "),
            server.TranscriptMessage(role="client", text="The market feels uncertain."),
        ]

        self.assertEqual(
            reflection_guide.build_reflection_guide_transcript_signature(history),
            '["I am worried about my job.","The market feels uncertain."]',
        )
        self.assertEqual(
            reflection_guide.build_reflection_guide_transcript_signature(
                history,
                provided_signature="already-built",
            ),
            "already-built",
        )

    def test_reflection_guide_module_prompt_uses_only_client_turns(self) -> None:
        prompt = reflection_guide.build_reflection_guide_evaluation_prompt(
            server.load_scenario_by_id("stress_reframing_001"),
            server.load_evaluation_by_id("evaluation_stress_reframing_001"),
            [
                server.TranscriptMessage(role="coach", text="You already created a balanced reframe."),
                server.TranscriptMessage(role="client", text="I am worried I might lose my job."),
            ],
        )

        self.assertIn("I am worried I might lose my job.", prompt)
        self.assertNotIn("You already created a balanced reframe.", prompt)
        self.assertIn("Evaluate reflection-guide progress", prompt)

    def test_reflection_guide_module_llm_evaluator_uses_injected_dependencies(self) -> None:
        scenario = server.load_scenario_by_id("stress_reframing_001")
        evaluation = server.load_evaluation_by_id("evaluation_stress_reframing_001")
        captured_request = {}

        def fake_create_openai_response(*args, **kwargs):
            captured_request["args"] = args
            captured_request["kwargs"] = kwargs
            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "items": [
                            {
                                "item_id": evaluation["sections"][0]["items"][0]["item_id"],
                                "status": "Met",
                                "evidence_text": "I am worried I might lose my job.",
                                "reason": "Client named the stressful thought.",
                            }
                        ]
                    }
                )
            )

        payload = reflection_guide.evaluate_reflection_guide_with_llm(
            scenario,
            evaluation,
            [
                server.TranscriptMessage(role="client", text="I am worried I might lose my job."),
                server.TranscriptMessage(role="coach", text="What evidence supports that?"),
            ],
            transcript_signature="module-signature",
            create_openai_response=fake_create_openai_response,
            parse_generation_response_text=json.loads,
            patient_chat_model="test-model",
            max_output_tokens=123,
            username="module-user",
            session_id="module-session",
        )

        self.assertEqual(payload["transcript_signature"], "module-signature")
        self.assertGreater(payload["final_score"], 0)
        self.assertEqual(payload["section_scores"][0]["items"][0]["status_label"], "Met")
        self.assertEqual(captured_request["args"][0], "client_reflection_guide")
        self.assertEqual(captured_request["kwargs"]["model"], "test-model")
        self.assertEqual(captured_request["kwargs"]["max_output_tokens"], 123)
        self.assertEqual(captured_request["kwargs"]["username"], "module-user")
        self.assertNotIn(
            "What evidence supports that?",
            captured_request["kwargs"]["input"][0]["content"],
        )

    def test_reflection_guide_evaluate_scores_client_transcript_with_llm(self) -> None:
        fake_response = SimpleNamespace(
            output_text=json.dumps(
                {
                    "items": [
                        {
                            "item_id": "names_stress_thought",
                            "status": "Met",
                            "evidence_text": "I'm worried that I might lose my job.",
                            "reason": "The client named a specific worry.",
                        },
                        {
                            "item_id": "balanced_reframe",
                            "status": "Partial",
                            "evidence_text": "The job market is really bad right now.",
                            "reason": "The client started evidence checking but has not balanced it yet.",
                        },
                        {
                            "item_id": "spots_pattern",
                            "status": "Not yet demonstrated",
                            "evidence_text": "",
                            "reason": "No pattern, feeling, or body signal was named.",
                        },
                        {
                            "item_id": "grounded_action",
                            "status": "Not yet demonstrated",
                            "evidence_text": "",
                            "reason": "No next action was named.",
                        },
                    ]
                }
            ),
            id="guide_response_123",
        )
        with patch.object(server.client.responses, "create", return_value=fake_response) as create_mock:
            payload = server.evaluate_reflection_guide(
                server.ReflectionGuideEvaluationRequest(
                    session_id="guide_session",
                    scenario_id="stress_reframing_001",
                    transcript_signature='["I’m worried that I might lose my job."]',
                    history=[
                        server.TranscriptMessage(role="client", text="I'm worried that I might lose my job."),
                        server.TranscriptMessage(role="coach", text="What evidence supports that?"),
                        server.TranscriptMessage(role="client", text="The job market is really bad right now."),
                    ],
                ),
                username=self.authenticated_username(),
            )

        self.assertEqual(payload["source"], "llm")
        self.assertEqual(payload["final_score"], 3)
        self.assertEqual(payload["max_score"], 10)
        self.assertEqual(payload["domain_breakdown"]["reflective"]["awarded_points"], 3)
        self.assertEqual(payload["domain_breakdown"]["reflective"]["max_points"], 4)
        self.assertEqual(payload["section_scores"][0]["items"][0]["status_label"], "Met")
        self.assertEqual(payload["section_scores"][0]["items"][1]["status_label"], "Partial")
        self.assertEqual(
            payload["section_scores"][0]["items"][0]["evidence_quotes"][0]["text"],
            "I'm worried that I might lose my job.",
        )
        request_args = create_mock.call_args.kwargs
        self.assertEqual(request_args["metadata"]["surface"], "client_reflection_guide")
        self.assertEqual(request_args["metadata"]["route"], "/reflection-guide/evaluate")
        self.assertNotIn("What evidence supports that?", request_args["input"][0]["content"])

    def test_reflection_guide_evaluate_ignores_coach_only_transcript(self) -> None:
        with patch.object(server.client.responses, "create") as create_mock:
            payload = server.evaluate_reflection_guide(
                server.ReflectionGuideEvaluationRequest(
                    session_id="coach_only_guide_session",
                    scenario_id="stress_reframing_001",
                    transcript_signature="[]",
                    history=[
                        server.TranscriptMessage(
                            role="coach",
                            text="You created a balanced reframe and named a next step.",
                        )
                    ],
                ),
                username=self.authenticated_username(),
            )

        self.assertEqual(payload["final_score"], 0)
        self.assertEqual(payload["domain_breakdown"]["reflective"]["awarded_points"], 0)
        self.assertEqual(payload["domain_breakdown"]["communication"]["awarded_points"], 0)
        self.assertFalse(create_mock.called)

    def test_reflection_guide_heuristic_scores_screenshot_like_transcript(self) -> None:
        evaluation = server.load_evaluation_by_id("evaluation_stress_reframing_001")
        history = [
            server.TranscriptMessage(role="client", text="I'm worried that I might lose my job."),
            server.TranscriptMessage(
                role="client",
                text="Well, my boss says a lot of good things about me.",
            ),
            server.TranscriptMessage(role="client", text="The market is tough."),
            server.TranscriptMessage(
                role="client",
                text="But I might be fairly secure in my job because people like me there.",
            ),
            server.TranscriptMessage(role="client", text="Probably more like a four right now."),
            server.TranscriptMessage(role="client", text="I'll leave it as an optional tool for later."),
        ]

        payload = server.build_heuristic_reflection_guide_scores(
            evaluation,
            history,
            transcript_signature="screenshot-like",
        )

        self.assertGreater(payload["final_score"], 0)
        self.assertGreaterEqual(payload["domain_breakdown"]["reflective"]["awarded_points"], 4)
        self.assertGreater(payload["domain_breakdown"]["communication"]["awarded_points"], 0)
        self.assertEqual(payload["section_scores"][0]["items"][0]["status_label"], "Met")
        self.assertEqual(payload["section_scores"][0]["items"][1]["status_label"], "Met")
        self.assertIn(
            "fairly secure",
            payload["section_scores"][0]["items"][1]["evidence_quotes"][0]["text"],
        )

    def test_reflection_guide_endpoint_returns_heuristic_fallback_when_openai_fails(self) -> None:
        with patch.object(server.client.responses, "create", side_effect=RuntimeError("model unavailable")):
            payload = server.evaluate_reflection_guide(
                server.ReflectionGuideEvaluationRequest(
                    session_id="fallback_guide_session",
                    scenario_id="stress_reframing_001",
                    transcript_signature="fallback-signature",
                    history=[
                        server.TranscriptMessage(role="client", text="I'm worried that I might lose my job."),
                        server.TranscriptMessage(
                            role="client",
                            text="But I might be fairly secure because my boss gives me good feedback.",
                        ),
                    ],
                ),
                username=self.authenticated_username(),
            )

        self.assertEqual(payload["source"], "heuristic_fallback")
        self.assertGreater(payload["final_score"], 0)
        self.assertGreaterEqual(payload["domain_breakdown"]["reflective"]["awarded_points"], 4)

    def test_reflection_guide_heuristic_scores_values_clarity_transcript(self) -> None:
        evaluation = server.load_evaluation_by_id("evaluation_values_clarity_001")
        history = [
            server.TranscriptMessage(role="client", text="Intellectual curiosity."),
            server.TranscriptMessage(
                role="client",
                text="I want to learn more about artificial intelligence.",
            ),
            server.TranscriptMessage(role="client", text="I think building something."),
            server.TranscriptMessage(role="client", text="I think probably building an LLM wiki."),
        ]

        payload = server.build_heuristic_reflection_guide_scores(
            evaluation,
            history,
            transcript_signature="values-screenshot-like",
        )

        self.assertGreater(payload["final_score"], 0)
        self.assertGreater(payload["domain_breakdown"]["reflective"]["awarded_points"], 0)
        self.assertGreater(payload["domain_breakdown"]["communication"]["awarded_points"], 0)
        self.assertEqual(payload["section_scores"][0]["items"][1]["status_label"], "Met")
        self.assertIn(
            "Intellectual curiosity",
            payload["section_scores"][0]["items"][1]["evidence_quotes"][0]["text"],
        )
        self.assertIn(
            payload["section_scores"][1]["items"][1]["status_label"],
            ["Met", "Partial"],
        )

    def test_reflection_guide_endpoint_returns_values_heuristic_fallback_when_openai_fails(self) -> None:
        with patch.object(server.client.responses, "create", side_effect=RuntimeError("model unavailable")):
            payload = server.evaluate_reflection_guide(
                server.ReflectionGuideEvaluationRequest(
                    session_id="values_fallback_session",
                    scenario_id="values_clarity_001",
                    transcript_signature="values-fallback-signature",
                    history=[
                        server.TranscriptMessage(role="client", text="Intellectual curiosity."),
                        server.TranscriptMessage(
                            role="client",
                            text="I think probably building an LLM wiki.",
                        ),
                    ],
                ),
                username=self.authenticated_username(),
            )

        self.assertEqual(payload["source"], "heuristic_fallback")
        self.assertGreater(payload["final_score"], 0)
        self.assertGreater(payload["domain_breakdown"]["reflective"]["awarded_points"], 0)

    def test_coach_chat_retries_max_token_incomplete_response_once(self) -> None:
        incomplete_response = SimpleNamespace(
            output_text="You are noticing that the job market feels scary, and",
            id="response_incomplete",
            status="incomplete",
            incomplete_details=SimpleNamespace(reason="max_output_tokens"),
        )
        complete_response = SimpleNamespace(
            output_text=(
                "You are noticing that the job market feels scary, and that makes sense. "
                "What is one concrete sign from your current role that points toward stability?"
            ),
            id="response_complete",
            status="completed",
        )

        with patch.object(
            server.client.responses,
            "create",
            side_effect=[incomplete_response, complete_response],
        ) as create_mock:
            reply, response_id = server.generate_coach_reply(
                message="The job market is really bad right now.",
                scenario_data=server.load_scenario_by_id("stress_reframing_001"),
                history=[],
                username="test-user",
                session_id="chat_session",
            )

        self.assertEqual(response_id, "response_complete")
        self.assertIn("concrete sign", reply)
        self.assertEqual(create_mock.call_count, 2)
        first_request_args = create_mock.call_args_list[0].kwargs
        retry_request_args = create_mock.call_args_list[1].kwargs
        self.assertEqual(first_request_args["max_output_tokens"], server.PATIENT_CHAT_MAX_OUTPUT_TOKENS)
        self.assertEqual(
            retry_request_args["max_output_tokens"],
            server.PATIENT_CHAT_RETRY_MAX_OUTPUT_TOKENS,
        )

    def test_coach_prompt_includes_cbt_informed_skills_without_therapy_framing(self) -> None:
        instructions = server.build_coach_instructions(
            server.load_scenario_by_id("stress_reframing_001"),
            [
                server.TranscriptMessage(
                    role="client",
                    text="I think this will be a disaster and I can never fix it.",
                )
            ],
        )

        self.assertIn("SKILLS-BASED REFLECTION LOOP", instructions)
        self.assertIn("Reflect before redirecting", instructions)
        self.assertIn("Treat thoughts as hypotheses, not facts", instructions)
        self.assertIn("Use curiosity over correction", instructions)
        self.assertIn("Avoid clinical labels unless already present", instructions)
        self.assertIn("Always finish with a complete sentence", instructions)
        self.assertIn("never stop mid-phrase", instructions)
        self.assertIn("situation", instructions.lower())
        self.assertIn("balanced perspective", instructions.lower())
        self.assertIn("tiny next action", instructions.lower())
        self.assertIn("without calling the session CBT or therapy", instructions)
        self.assertIn("Detected 'catastrophizing'", instructions)
        self.assertIn("never a label", instructions)

    def test_approved_scenarios_include_skill_loop_signals(self) -> None:
        observation_terms = (
            "situation",
            "thought",
            "feeling",
            "body",
            "cue",
            "story",
            "assumption",
            "pressure",
        )
        balance_terms = (
            "balanced",
            "evidence",
            "also true",
            "tradeoff",
            "without over-blaming",
            "separate",
            "less judgment",
            "curiosity",
            "complicates",
            "honest",
            "check",
        )
        action_terms = ("next action", "next step", "tiny action", "action", "experiment", "practice", "try")

        for summary in server.list_approved_scenario_summaries():
            scenario = server.load_scenario_by_id(summary["scenario_id"])
            haystack = json.dumps(
                {
                    "dialogue_instructions": scenario.get("dialogue_instructions"),
                    "concept_details": scenario.get("concept_details"),
                    "client_reflection_goals": scenario.get("client_reflection_goals"),
                    "fallback_response": scenario.get("fallback_response"),
                }
            ).lower()

            self.assertTrue(
                any(term in haystack for term in observation_terms),
                summary["scenario_id"],
            )
            self.assertTrue(
                any(term in haystack for term in balance_terms),
                summary["scenario_id"],
            )
            self.assertTrue(
                any(term in haystack for term in action_terms),
                summary["scenario_id"],
            )

    def test_admin_generation_uses_new_route_and_metadata(self) -> None:
        with patch.object(
            server.client.responses,
            "create",
            return_value=SimpleNamespace(output_text=make_generation_payload()),
        ) as create_mock:
            body = server.generate_scenario_bundle(
                server.AdminScenarioGenerationRequest(
                    scenario_description="Create a mindfulness reflective journaling scenario.",
                    client_reflection_goals=["Explain mindfulness", "Name a small practice"],
                    specialty_context="Core Wellbeing",
                    target_concept="Mindfulness",
                ),
                username="test-user",
            )

        self.assertEqual(body["scenarioData"]["scenario_id"], "generated_mindfulness")
        self.assertEqual(body["evaluationData"]["evaluation_id"], "evaluation_mindfulness")
        request_args = create_mock.call_args.kwargs
        self.assertEqual(request_args["metadata"]["surface"], "admin_scenario_generation")
        self.assertEqual(request_args["metadata"]["route"], "/admin/generate-scenario-bundle")
        self.assertIn("life-coaching reflective journal scenario", request_args["instructions"])

    def test_content_review_approval_no_longer_requires_source_links(self) -> None:
        scenario = server.load_scenario_by_id("mindful_pause_001")
        evaluation = server.load_evaluation_by_id("evaluation_mindful_pause_001")
        review = server.build_content_review_review(scenario, evaluation, [])
        issue_messages = " ".join(issue["message"] for issue in review["blocking_issues"])

        self.assertNotIn("guideline", issue_messages.lower())
        self.assertNotIn("peer-reviewed", issue_messages.lower())
        self.assertEqual(review["blocking_issues"], [])

        old_scenarios_dir = server.SCENARIOS_DIR
        old_evaluations_dir = server.EVALUATIONS_DIR
        evaluation = {**evaluation, "evaluation_id": scenario["evaluation_id"]}
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                temp_path = Path(temp_dir)
                server.SCENARIOS_DIR = temp_path / "scenarios"
                server.EVALUATIONS_DIR = temp_path / "evaluations"
                server.ensure_storage_dirs()
                server.write_json_file(server.get_scenario_path(scenario["scenario_id"]), scenario)
                server.write_json_file(server.get_evaluation_path(evaluation["evaluation_id"]), evaluation)

                approved = server.approve_scenario_for_clients(
                    scenario["scenario_id"],
                    server.AdminScenarioApprovalRequest(
                        reviewer_name="Content Reviewer",
                        attested=True,
                    ),
                )
            finally:
                server.SCENARIOS_DIR = old_scenarios_dir
                server.EVALUATIONS_DIR = old_evaluations_dir
        self.assertEqual(approved["content_review"]["review_status"], "approved")

    def test_content_review_blocks_promotional_or_invalid_confirmed_links(self) -> None:
        scenario = server.load_scenario_by_id("mindful_pause_001")
        evaluation = server.load_evaluation_by_id("evaluation_mindful_pause_001")
        review = server.build_content_review_review(
            scenario,
            evaluation,
            [
                {
                    "source_name": "Promotional source",
                    "url": "https://sponsor-example.com/product",
                    "source_type": "press_release",
                    "commercial_risk": "high",
                    "review_state": "confirmed",
                },
                {
                    "source_name": "Bad link",
                    "url": "not-a-url",
                    "source_type": "reference_material",
                    "commercial_risk": "low",
                    "review_state": "confirmed",
                },
            ],
        )
        issue_codes = {issue["code"] for issue in review["blocking_issues"]}

        self.assertIn("promotional_source_risk", issue_codes)
        self.assertIn("invalid_evidence_link", issue_codes)

    def test_stored_payload_normalization_keeps_canonical_coaching_fields(self) -> None:
        normalized = server.normalize_stored_scenario_payload(
            {
                "scenario_id": "stored_scenario",
                "coach_profile": {"name": "Reflection Coach"},
                "client_reflection_goals": ["Notice one body cue"],
                "evaluation_id": "stored_evaluation",
                "content_review": {
                    "content_attestation": {"reviewer_name": "Reviewer", "attested": True}
                },
                "coaching_concept": "Mindfulness",
                "concept_details": {
                    "concept_summary": "Notice present-moment experience.",
                    "practice_steps": ["Rushing"],
                },
                "reflection_context": {
                    "life_context": "Shared household",
                },
                "coach_notes": {
                    "general": "Warm and concise",
                },
            }
        )

        self.assertEqual(normalized["scenario_id"], "stored_scenario")
        self.assertEqual(normalized["coach_profile"]["name"], "Reflection Coach")
        self.assertEqual(normalized["evaluation_id"], "stored_evaluation")
        self.assertEqual(normalized["content_review"]["content_attestation"]["reviewer_name"], "Reviewer")
        self.assertEqual(normalized["concept_details"]["concept_summary"], "Notice present-moment experience.")
        self.assertIn("Rushing", normalized["concept_details"]["practice_steps"])
        self.assertEqual(normalized["reflection_context"]["life_context"], "Shared household")
        self.assertEqual(normalized["coach_notes"]["general"], "Warm and concise")

    def test_auth_login_handles_non_ascii_credentials_without_crashing(self) -> None:
        from fastapi import HTTPException, Response
        from starlette.requests import Request

        scope = {"type": "http", "scheme": "http", "headers": []}
        req = Request(scope)
        res = Response()
        with patch.dict(os.environ, {"LOGIN_USERNAME": "demo", "LOGIN_PASSWORD": "secret"}):
            with self.assertRaises(HTTPException) as ctx:
                server.auth_login(req, res, server.DemoLoginRequest(username="üser", password="pässwörd"))
            self.assertEqual(ctx.exception.status_code, 401)

    def test_session_store_evicts_oldest_entries_when_full(self) -> None:
        with patch.object(server, "MAX_ACTIVE_SESSIONS", 3), patch.dict(server.SESSION_STORE, {}, clear=True):
            for idx in range(5):
                server.get_session_state(f"sess_{idx}")
            self.assertEqual(len(server.SESSION_STORE), 3)
            self.assertEqual(list(server.SESSION_STORE.keys()), ["sess_2", "sess_3", "sess_4"])

    def test_chat_request_enforces_length_limits(self) -> None:
        from pydantic import ValidationError

        with self.assertRaises(ValidationError):
            server.ChatRequest(session_id="s1", message="x" * 4001)
        with self.assertRaises(ValidationError):
            server.ChatRequest(
                session_id="s1",
                message="hi",
                history=[server.TranscriptMessage(role="client", text="ok") for _ in range(81)],
            )

    def test_reflection_guide_request_accepts_realistic_multi_turn_signature(self) -> None:
        multi_turn_signature = json.dumps([
            "Right before our morning stand-up, I noticed my shoulders creeping up toward my ears.",
            "Mindfulness to me means noticing tension without immediately judging myself for feeling behind.",
            "Tomorrow I can take a ten-second exhale and drop my shoulders right as I open my laptop.",
        ])
        self.assertGreater(len(multi_turn_signature), 256)
        req = server.ReflectionGuideEvaluationRequest(
            session_id="s1",
            scenario_id="mindful_pause_001",
            transcript_signature=multi_turn_signature,
            history=[server.TranscriptMessage(role="client", text="I noticed my shoulders tensing up.")],
        )
        self.assertEqual(req.transcript_signature, multi_turn_signature)


if __name__ == "__main__":
    unittest.main()
