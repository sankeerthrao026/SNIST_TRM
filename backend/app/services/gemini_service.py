import json
import os
import time
from typing import Dict, Any, Optional
from app.config import settings
from app.services.llm_monitor import llm_monitor

class GeminiService:
    def __init__(self):
        self.api_key = settings.GEMINI_API_KEY
        self.gemini_model = settings.GEMINI_MODEL or "gemini-3.8-flash"
        self.nvidia_api_key = settings.NVIDIA_API_KEY
        self.nvidia_base_url = (settings.NVIDIA_BASE_URL or "https://integrate.api.nvidia.com/v1").rstrip("/")
        self.nvidia_model = settings.NVIDIA_MODEL or "nvidia/nemotron-3-ultra-550b-a55b"
        self.client = None
        self.last_model_used = None
        self.last_failure_reason: Optional[str] = None
        self._last_gemini_error: Optional[str] = None
        self._last_nvidia_error: Optional[str] = None
        self._init_client()

    @staticmethod
    def _sanitize_error_reason(provider: str, err_text: str) -> str:
        """Return a short, secret-free failure label suitable for user-facing fallback notices."""
        lower = (err_text or "").lower()
        if "429" in lower or "quota" in lower or "resource_exhausted" in lower:
            return f"{provider} 429 quota exceeded"
        if "401" in lower or "403" in lower or "api_key" in lower or "unauthorized" in lower or "permission" in lower:
            return f"{provider} auth error"
        if "timeout" in lower or "timed out" in lower:
            return f"{provider} timeout"
        if "503" in lower or "unavailable" in lower:
            return f"{provider} unavailable"
        if "404" in lower:
            return f"{provider} model not found"
        return f"{provider} unavailable"

    def _record_all_providers_failed(self) -> None:
        parts = [p for p in (self._last_gemini_error, self._last_nvidia_error) if p]
        if not parts:
            self.last_failure_reason = "No AI provider configured or available"
        else:
            self.last_failure_reason = "; ".join(parts)

    def _init_client(self):
        if self.api_key:
            try:
                from google import genai
                from google.genai import types
                self.client = genai.Client(
                    api_key=self.api_key,
                    http_options=types.HttpOptions(timeout=25000)
                )
            except Exception:
                self.client = None

    def is_available(self) -> bool:
        return bool((self.client and self.api_key) or self.nvidia_api_key)

    def _call_nvidia_nim(
        self,
        system_prompt: str,
        user_prompt: str,
        max_tokens: int = 2048,
        temperature: float = 0.2,
        json_mode: bool = True,
    ) -> Optional[str]:
        if not self.nvidia_api_key:
            self._last_nvidia_error = None
            return None
        import httpx
        self._last_nvidia_error = None
        candidate_models = [
            self.nvidia_model,
            "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
            "nvidia/nemotron-3.5-lightning-30b-a3b",
        ]
        headers = {
            "Authorization": f"Bearer {self.nvidia_api_key}",
            "Content-Type": "application/json",
        }
        for model in candidate_models:
            t_start = time.time()
            llm_monitor.record_request_start("secondary", model)
            try:
                payload = {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "chat_template_kwargs": {"enable_thinking": False},
                }
                if json_mode:
                    payload["response_format"] = {"type": "json_object"}
                resp = httpx.post(
                    f"{self.nvidia_base_url}/chat/completions",
                    headers=headers,
                    json=payload,
                    timeout=httpx.Timeout(25.0, connect=5.0),
                )
                t_dur = (time.time() - t_start) * 1000
                if resp.status_code == 200:
                    data = resp.json()
                    content = (data.get("choices") or [{}])[0].get("message", {}).get("content")
                    if not content or not str(content).strip():
                        self._last_nvidia_error = "NVIDIA empty response"
                        llm_monitor.record_request_failure("secondary", model, "EMPTY_CONTENT", "Empty response content")
                        continue
                    self.last_model_used = f"NVIDIA NIM • {model}"
                    self.last_failure_reason = None
                    self._last_nvidia_error = None
                    usage = data.get("usage") or {}
                    llm_monitor.record_request_success(
                        "secondary",
                        model,
                        input_tokens=usage.get("prompt_tokens"),
                        output_tokens=usage.get("completion_tokens"),
                        total_tokens=usage.get("total_tokens"),
                        latency_ms=t_dur,
                    )
                    print(f"[AI Advisory] Fallback inference completed | Latency: {t_dur:.1f}ms | Status: SUCCESS")
                    return content
                else:
                    err_msg = resp.text[:150]
                    self._last_nvidia_error = self._sanitize_error_reason("NVIDIA", f"HTTP {resp.status_code} {err_msg}")
                    print(f"[AI Advisory] Fallback request failed (HTTP {resp.status_code}) - {err_msg}")
                    llm_monitor.record_request_failure("secondary", model, f"HTTP_{resp.status_code}", err_msg, status_code=resp.status_code)
                    if resp.status_code in (401, 403, 404, 429, 503):
                        # Fast fail: Auth or service exhaustion affects all models on this key
                        break
            except Exception as e:
                t_dur = (time.time() - t_start) * 1000
                self._last_nvidia_error = self._sanitize_error_reason("NVIDIA", str(e))
                print(f"[AI Advisory] Fallback request timed out / exception ({e})")
                llm_monitor.record_request_failure("secondary", model, "NETWORK_EXCEPTION", str(e))
        if not self._last_nvidia_error:
            self._last_nvidia_error = "NVIDIA unavailable"
        llm_monitor.record_fallback_activation("NVIDIA NIM", "local_fallback", "All NVIDIA candidate models failed or timed out")
        return None

    def _call_gemini(
        self,
        system_prompt: str,
        user_prompt: str,
        max_tokens: int = 2048,
        temperature: float = 0.2,
        json_mode: bool = True,
    ) -> Optional[str]:
        if not (self.client and self.api_key):
            self._last_gemini_error = None
            return None
        from google.genai import types
        self._last_gemini_error = None
        candidate_models = list(
            dict.fromkeys([m for m in [self.gemini_model, "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash"] if m])
        )
        for model in candidate_models:
            t_start = time.time()
            llm_monitor.record_request_start("primary", model)
            try:
                config_kwargs: Dict[str, Any] = {
                    "system_instruction": system_prompt,
                    "temperature": temperature,
                    "max_output_tokens": max_tokens,
                }
                if json_mode:
                    config_kwargs["response_mime_type"] = "application/json"
                response = self.client.models.generate_content(
                    model=model,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(**config_kwargs),
                )
                t_dur = (time.time() - t_start) * 1000
                text = getattr(response, "text", None)
                if text and text.strip():
                    self.last_model_used = f"Google Gemini • {model}"
                    self.last_failure_reason = None
                    self._last_gemini_error = None
                    usage_meta = getattr(response, "usage_metadata", None)
                    in_tok = getattr(usage_meta, "prompt_token_count", None) if usage_meta else None
                    out_tok = getattr(usage_meta, "candidates_token_count", None) if usage_meta else None
                    tot_tok = getattr(usage_meta, "total_token_count", None) if usage_meta else None
                    llm_monitor.record_request_success(
                        "primary",
                        model,
                        input_tokens=in_tok,
                        output_tokens=out_tok,
                        total_tokens=tot_tok,
                        latency_ms=t_dur,
                    )
                    print(f"[AI Advisory] Gemini inference completed | Latency: {t_dur:.1f}ms | Status: SUCCESS")
                    return text
                self._last_gemini_error = "Gemini empty response"
                llm_monitor.record_request_failure("primary", model, "EMPTY_CONTENT", "Empty response content")
            except Exception as e:
                err_str = str(e)
                self._last_gemini_error = self._sanitize_error_reason("Gemini", err_str)
                print(f"[AI Advisory] Gemini request failed ({err_str[:150]})")
                llm_monitor.record_request_failure("primary", model, "NETWORK_EXCEPTION", err_str)
                lower_err = err_str.lower()
                # Fast-fail only on invalid credentials/permissions; 429 quota falls back to next model
                if any(tok in lower_err for tok in ("401", "403", "api_key", "permission")):
                    break
        if not self._last_gemini_error:
            self._last_gemini_error = "Gemini unavailable"
        llm_monitor.record_fallback_activation(
            "Google Gemini",
            "secondary" if self.nvidia_api_key else "local_fallback",
            "All Gemini candidate models failed or timed out",
        )
        return None

    def generate_grounded_advice(
        self,
        user_query: str,
        retrieved_context: str,
        language: str = "en",
        history: Optional[list] = None,
        triveda_context: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Calls Gemini API with strict grounding on the retrieved ChromaDB context.
        Incorporates conversational history for multi-turn dialogue.
        Enforces structured JSON response with thinking_budget=0 and max_output_tokens=1024 for minimal latency.
        """
        if not self.is_available():
            return None

        is_te = language == "te"
        if is_te:
            system_prompt = """You are the RuralCred Advisor AI Engine.
You provide realistic, grounded, and concise business advisory for rural Indian micro-entrepreneurs.
CRITICAL MANDATORY LANGUAGE RULE:
The selected active application language is TELUGU (తెలుగు).
Respond entirely in Telugu. Do not include Hindi. Use Telugu as the primary language throughout the answer.
You MUST generate EVERY user-facing string value in the output JSON exclusively in natural, fluent Telugu (తెలుగు) script.
This applies unconditionally to all keys: 'reply', 'marketReach', 'opportunityAnalysis', 'swot', 'competitorDensity', 'pricingSuggestion', 'risks', and 'assumptions'.
STRICT GROUNDING RULES:
1. Answer the user's actual question directly in the 'reply' field.
2. Use retrieved context from ChromaDB as the factual basis.
3. Prefer district-specific evidence over generic category evidence.
4. Prefer category-specific evidence over generic business advice.
5. Do not invent localities, prices, margins, demand, competitors, schemes, or statistics.
6. Do not reuse a generic response merely because the category is the same.
7. If the retrieved evidence is insufficient to answer hyper-local details, explicitly explain what is available in the district knowledge base and what requires field verification.
8. Distinguish retrieved facts from general operational recommendations.
9. Do not claim that a locality is a 'best area' unless supported by retrieved district commercial hub evidence.
10. Never fabricate hyper-local information.
11. STRICT ANTI-CONTAMINATION: Focus 100% on the active domain. Do NOT mention unrelated domains.
12. Output valid JSON matching the exact schema requested without altering JSON keys."""
        else:
            system_prompt = """You are the RuralCred Advisor AI Engine.
You provide realistic, grounded, and concise business advisory for rural Indian micro-entrepreneurs.
CRITICAL MANDATORY LANGUAGE RULE:
The selected active application language is ENGLISH.
Respond entirely in English. Do not include Telugu, Hindi, or any other regional-language translations.
You MUST generate EVERY user-facing string value in the output JSON in clear, simple Indian English.
STRICT GROUNDING RULES:
1. Answer the user's actual question directly in the 'reply' field.
2. Use retrieved context from ChromaDB as the factual basis.
3. Prefer district-specific evidence over generic category evidence.
4. Prefer category-specific evidence over generic business advice.
5. Do not invent localities, prices, margins, demand, competitors, schemes, or statistics.
6. Do not reuse a generic response merely because the category is the same.
7. If the retrieved evidence is insufficient to answer hyper-local details, explicitly explain what is available in the district knowledge base and what requires field verification.
8. Distinguish retrieved facts from general operational recommendations.
9. Do not claim that a locality is a 'best area' unless supported by retrieved district commercial hub evidence.
10. Never fabricate hyper-local information.
11. STRICT ANTI-CONTAMINATION: Focus 100% on the active domain. Do NOT mention unrelated domains.
12. Output valid JSON matching the exact schema requested without altering JSON keys."""

        history_text = ""
        if history and len(history) > 0:
            formatted_turns = []
            for item in history[-6:]:
                role_val = item.get("role") if isinstance(item, dict) else getattr(item, "role", "user")
                content_val = item.get("content") if isinstance(item, dict) else getattr(item, "content", "")
                speaker = "Entrepreneur" if role_val == "user" else "Advisor"
                formatted_turns.append(f"{speaker}: {content_val}")
            history_text = "CONVERSATION HISTORY (RECENT TURNS):\n" + "\n".join(formatted_turns) + "\n\n"

        lang_directive = (
            "MANDATORY: Respond entirely in Telugu. Do not include Hindi. Use Telugu as the primary language throughout the answer. Keep technical names, proper nouns, numbers, currency values, and unavoidable technical terminology in their standard form where appropriate."
            if is_te
            else "MANDATORY: Respond entirely in English. Do not include Telugu, Hindi, or any other regional-language translations. Do not provide bilingual terminology. Answer the user's question directly and completely in English."
        )

        triveda_block = ""
        if triveda_context and triveda_context.strip():
            triveda_block = (
                "\n\nTRIVEDA DETERMINISTIC SIGNALS & GUARDRAILS:\n"
                f"{triveda_context.strip()}\n"
                "MANDATORY: NEVER override a TriVeda 'Do NOT buy', WARN, ABSTAIN, or blocked directive. "
                "If a guardrail says 'Do NOT buy', clearly advise NOT to buy and state the exact reason."
            )

        prompt = f"""{history_text}CURRENT USER INQUIRY & CALCULATION CONTEXT:
{user_query}

RETRIEVED LOCAL CONTEXT (ChromaDB Vector Store):
{retrieved_context}{triveda_block}

{lang_directive}
Return a valid JSON object with the following structure:
{{
  "reply": "Direct, precise answer to the user's inquiry first, followed by clear step-by-step numbers, unit economics, and actionable guidance.",
  "marketReach": {{
    "headline": "string",
    "details": "string",
    "targetSegment": "string",
    "estimatedLocalDemand": "string"
  }},
  "opportunityAnalysis": {{
    "overview": "string",
    "primaryDrivers": ["string", "string"],
    "seasonalOpportunity": "string"
  }},
  "swot": {{
    "strengths": ["string", "string"],
    "weaknesses": ["string", "string"],
    "opportunities": ["string", "string"],
    "threats": ["string", "string"]
  }},
  "competitorDensity": {{
    "densityLevel": "Low|Moderate|High",
    "description": "string",
    "mitigationStrategy": "string"
  }},
  "pricingSuggestion": {{
    "recommendedBand": "string",
    "benchmarkComparison": "string",
    "marginTarget": "string"
  }},
  "risks": ["string", "string"],
  "assumptions": ["string"]
}}"""

        # 1. Primary Engine: Google Gemini
        if self.client and self.api_key:
            gemini_text = self._call_gemini(system_prompt, prompt, max_tokens=2048, json_mode=True)
            if gemini_text:
                parsed = self._parse_advisory_json(gemini_text, "Gemini")
                if parsed is not None:
                    return parsed

        # 2. Secondary Fallback: NVIDIA NIM (Nemotron)
        if self.nvidia_api_key:
            nim_text = self._call_nvidia_nim(system_prompt, prompt, max_tokens=2048, json_mode=True)
            if nim_text:
                parsed = self._parse_advisory_json(nim_text, "NVIDIA NIM")
                if parsed is not None:
                    return parsed

        # 3. Final Safety Fallback: Deterministic Grounded Engine
        self._record_all_providers_failed()
        llm_monitor.record_request_start("local_fallback")
        llm_monitor.record_request_success("local_fallback", "local-dataset-synthesizer", latency_ms=0)
        print(f"[AI Advisory] Grounded deterministic fallback activated ({self.last_failure_reason})")
        return None

    def _parse_advisory_json(self, raw_text: str, provider_label: str) -> Optional[Dict[str, Any]]:
        try:
            import re
            json_match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", raw_text)
            raw_json = json_match.group(1).strip() if json_match else raw_text.strip()
            if not raw_json.startswith("{"):
                brace_idx = raw_json.find("{")
                if brace_idx != -1:
                    raw_json = raw_json[brace_idx:]
            if not raw_json.endswith("}"):
                last_brace = raw_json.rfind("}")
                if last_brace != -1:
                    raw_json = raw_json[: last_brace + 1]

            try:
                return json.loads(raw_json)
            except Exception:
                sanitized = re.sub(
                    r"[\x00-\x1F]+",
                    lambda m: " " if m.group(0) in ("\n", "\r", "\t") else "",
                    raw_json,
                )
                sanitized = re.sub(r",\s*([\]}])", r"\1", sanitized)
                return json.loads(sanitized)
        except Exception as e:
            print(f"[WARN] Failed to parse {provider_label} advisory JSON: {e}")
            return None

    def generate_conversational_finance_reply(
        self,
        user_query: str,
        loan_context: Dict[str, Any],
        language: str = "en",
        history: Optional[list] = None,
        triveda_context: Optional[str] = None,
    ) -> Optional[str]:
        """
        Calls GPT/Nemotron API with full awareness of deterministic loan figures,
        demographics (gender, social category), working capital split, and seasonal moratorium.
        Returns a plain-language conversational advisor reply in the requested language.
        """
        if not self.is_available():
            return None

        is_te = language == "te"
        if is_te:
            system_prompt = """You are the RuralCred AI Loan & Finance Advisor.
You converse with rural Indian micro-entrepreneurs in supportive, respectful, and practical language.
CRITICAL MANDATORY LANGUAGE RULE:
The selected active application language is TELUGU (తెలుగు).
Respond entirely in Telugu. Do not include Hindi. Use Telugu as the primary language throughout the answer. Keep technical names, proper nouns, numbers, currency values, and unavoidable technical terminology in their standard form where appropriate.
You MUST generate your entire conversational response in natural, fluent Telugu (తెలుగు) script.
STRICT RULES:
1. Do NOT write in English. Do NOT provide bilingual text.
2. Even if the user inquiry or loan context is in English, your response MUST be in pure Telugu script.
3. NEVER alter, hallucinate, or recalculate the verified loan numbers provided in the LOAN SUMMARY below (these are calculated deterministically by our banking engine).
4. Directly answer the entrepreneur's question or follow-up, referencing their exact loan amount, EMI, working capital split, or seasonal moratorium where appropriate.
5. Tailor your explanation to their demographic profile (e.g. woman entrepreneur, SC/ST/OBC category, rural location)."""
        else:
            system_prompt = """You are the RuralCred AI Loan & Finance Advisor.
You converse with rural Indian micro-entrepreneurs in supportive, respectful, and practical language.
CRITICAL MANDATORY LANGUAGE RULE:
The selected active application language is ENGLISH.
Respond entirely in English. Do not include Telugu, Hindi, or any other regional-language translations. Do not provide bilingual terminology. Answer the user's question directly and completely in English.
You MUST generate your entire conversational response in clear, simple English.
STRICT RULES:
1. Output pure English with clear financial terminology. Do NOT generate Telugu, Hindi, or bilingual terms.
2. Even if the user inquiry is in Telugu script, your response MUST be in English.
3. NEVER alter, hallucinate, or recalculate the verified loan numbers provided in the LOAN SUMMARY below (these are calculated deterministically by our banking engine).
4. Directly answer the entrepreneur's question or follow-up, referencing their exact loan amount, EMI, working capital split, or seasonal moratorium where appropriate.
5. Tailor your explanation to their demographic profile (e.g. woman entrepreneur, SC/ST/OBC category, rural location)."""

        history_text = ""
        if history and len(history) > 0:
            formatted_turns = []
            for item in history[-8:]:
                role_val = item.get("role") if isinstance(item, dict) else getattr(item, "role", "user")
                content_val = item.get("content") if isinstance(item, dict) else getattr(item, "content", "")
                speaker = "Entrepreneur" if role_val == "user" else "Loan Advisor"
                formatted_turns.append(f"{speaker}: {content_val}")
            history_text = "PREVIOUS CONVERSATION:\n" + "\n".join(formatted_turns) + "\n\n"

        lang_instruction = (
            "MANDATORY: Respond entirely in Telugu. Do not include Hindi. Use Telugu as the primary language throughout the answer. Keep technical names, proper nouns, numbers, currency values, and unavoidable technical terminology in their standard form where appropriate."
            if is_te
            else "MANDATORY: Respond entirely in English. Do not include Telugu, Hindi, or any other regional-language translations. Do not provide bilingual terminology. Answer the user's question directly and completely in English."
        )

        effective_triveda = (triveda_context or loan_context.get("trivedaContext") or "").strip()
        triveda_block = ""
        if effective_triveda:
            triveda_block = (
                "\n\nTRIVEDA DETERMINISTIC SIGNALS & GUARDRAILS:\n"
                f"{effective_triveda}\n"
                "MANDATORY: NEVER override a TriVeda 'Do NOT buy', WARN, ABSTAIN, or blocked directive. "
                "If a guardrail says 'Do NOT buy', clearly advise NOT to buy and state the exact reason."
            )

        prompt = f"""{history_text}CURRENT USER PROFILE:
- Name: {loan_context.get('userName', 'Entrepreneur')}
- Business: {loan_context.get('category', 'Dairy Farming')}
- Location: {loan_context.get('location', 'Warangal, Telangana')}
- Demographics: {loan_context.get('gender', 'female')}, {loan_context.get('socialCategory', 'OBC')}

CURRENT FINANCIAL SUMMARY:
- Monthly Revenue: ₹{loan_context.get('monthlyRevenue', 0):,.0f}
- Monthly Expenses: ₹{loan_context.get('monthlyExpenses', 0):,.0f}
- Net Monthly Cash Surplus: ₹{loan_context.get('monthlyProfit', 0):,.0f}
- Debt-Service Coverage Ratio (DSCR): {loan_context.get('dscr', 1.8)}x

DIGITAL LOGBOOK SUMMARY:
- Total Income: ₹{loan_context.get('totalIncome', 0):,.0f} | Total Expenses: ₹{loan_context.get('totalExpenses', 0):,.0f}
- Net Cash Flow: ₹{loan_context.get('netCashFlow', 0):,.0f}
- Top Expense Categories: {loan_context.get('topExpenseCategories', 'N/A')}

LOAN SUMMARY:
- Margin Capital (Equity): ₹{loan_context.get('marginCapital', 0):,.0f}
- Bank Loan Amount: ₹{loan_context.get('loanAmount', 0):,.0f}
- Total Project Outlay: ₹{loan_context.get('projectCost', 0):,.0f}
- Quarterly EMI: ₹{loan_context.get('quarterlyEmi', 0):,.0f}
- Interest Rate: {loan_context.get('interestRate', 'N/A')}% p.a. | Tenure: {loan_context.get('tenureYears', 'N/A')} Years
- Working Capital Split: ₹{loan_context.get('workingCapitalAmount', 0):,.0f} ({loan_context.get('workingCapitalPercent', 0)}%)
- Capital Expenditure (Capex) Split: ₹{loan_context.get('capexAmount', 0):,.0f} ({loan_context.get('capexPercent', 0)}%)
- Recommended Schemes: {loan_context.get('topSchemes')}
- Seasonal Moratorium Guidance: {loan_context.get('moratoriumGuidance')}

VERIFIED DETERMINISTIC CALCULATIONS FOR THIS QUESTION:
{loan_context.get('verifiedCalculationSummary', 'N/A')}{triveda_block}

CURRENT ENTREPRENEUR INQUIRY:
{user_query}

{lang_instruction}
Provide a direct, helpful, and professional conversational response (2 to 4 paragraphs) addressing the entrepreneur's question directly using the verified calculations above."""

        # 1. Primary Engine: Google Gemini
        if self.client and self.api_key:
            gemini_text = self._call_gemini(system_prompt, prompt, max_tokens=1024, json_mode=False)
            if gemini_text and gemini_text.strip():
                return gemini_text.strip()

        # 2. Secondary Engine: NVIDIA NIM (Nemotron)
        if self.nvidia_api_key:
            nim_text = self._call_nvidia_nim(system_prompt, prompt, max_tokens=1024, json_mode=False)
            if nim_text and nim_text.strip():
                return nim_text.strip()

        self._record_all_providers_failed()
        return None

gemini_service = GeminiService()
