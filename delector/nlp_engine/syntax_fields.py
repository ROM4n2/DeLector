# -*- coding: utf-8 -*-
"""
DeLector - German Syntax Field Helpers.

自 ``delector/nlp_engine/syntax_tree.py`` 原样搬移（P1 纯搬移，零逻辑变更）：
只读/写局部变量、不 import ``syntax_tree``（单向依赖 ``syntax_tables``）。
"""

from typing import Any, Callable, Dict, List, Optional, Tuple

from .syntax_tables import (
    FINITE_MODAL_AND_AUX_FORMS,
    INFINITIVE_CONNECTORS,
    INTERROGATIVE_WORDS,
    RELATIVE_PRONOUNS,
    SUBJUNCTIVE_FORMS,
    SUBORDINATING_CONJUNCTIONS,
)

# 与 syntax_tree 的 spaCy 降级占位同义：仅用于类型注解层，运行时不作断言（红线 1）。
Token = Any


def _is_subjunctive_token(t: Any) -> bool:
    """精准判断是否为虚拟式（Konjunktiv I / II）谓语动词。

    严格语言学纪律：
    1. 不定式（VVINF, VAINF, VMINF 或 VerbForm=Inf）绝非虚拟式谓语，
       必须排除与原形同形的不定式（如 kommen, gehen, bleiben）。
    2. 分词（VVPP, VAPP, VMPP 或 VerbForm=Part）绝非独立虚拟式谓语。
    3. 若形态分析明确标注为直陈式 Mood=Ind（如 soll, hat, ist），绝不能判定为虚拟式。
    4. 仅当形态标记包含 Sub，或有限动词形态命中 SUBJUNCTIVE_FORMS 且未标记 Ind 时，才视为虚拟式。
    """
    tag = getattr(t, "tag_", "")
    if tag.endswith("INF") or "Inf" in getattr(t, "morph", {}).get("VerbForm", []):
        return False
    if tag.endswith("PP") or "Part" in getattr(t, "morph", {}).get("VerbForm", []):
        return False
    morph_mood = getattr(t, "morph", {}).get("Mood", [])
    if "Ind" in morph_mood and "Sub" not in morph_mood:
        return False
    if "Sub" in morph_mood:
        return True
    text_lower = getattr(t, "text", "").lower()
    if text_lower in SUBJUNCTIVE_FORMS and (tag.endswith("FIN") or not tag):
        return True
    return False


def filter_non_punct_tokens(tokens: List[Token]) -> List[Token]:
    non_punct_tokens = [t for t in tokens if not t.is_punct and not t.is_space]
    if not non_punct_tokens:
        non_punct_tokens = tokens
    return non_punct_tokens


def find_main_finite_verb(tokens: List[Token]) -> Tuple[bool, Optional[Token]]:
    # Check if there is a main clause finite verb (e.g. following a comma in a preposed subclause)
    has_main_finite_verb = False
    main_fin_candidate: Optional[Token] = None

    # Look for a finite verb after a comma (V2 main clause after preposed subclause)
    for idx, t in enumerate(tokens):
        if t.text == "," and idx + 1 < len(tokens):
            next_tok = tokens[idx + 1]
            if (
                next_tok.pos_ in ("VERB", "AUX")
                or next_tok.tag_ in ("VVFIN", "VAFIN", "VMFIN")
                or next_tok.text.lower() in FINITE_MODAL_AND_AUX_FORMS
            ):
                has_main_finite_verb = True
                main_fin_candidate = next_tok
                break

    return has_main_finite_verb, main_fin_candidate


def embedded_relative_end(tokens: List[Token], marker_index: int, finite: Optional[Token]) -> Optional[int]:
    """Return the closing comma ID only for a relative with a continuing main clause."""
    if finite is None:
        return None

    marker = tokens[marker_index]
    relative = next((head for head in marker.ancestors if head.dep_ in ("rc", "re")), None)
    if relative is None or relative.i <= marker.i or relative.head.i >= marker.i:
        return None

    close = next(
        (idx for idx, token in enumerate(tokens) if token.i > relative.i and token.text == ","),
        None,
    )
    if close is None:
        return None

    tail: List[Token] = []
    for token in tokens[close + 1 :]:
        if token.is_punct:
            break
        if not token.is_space:
            tail.append(token)
    if not tail or tail[0].tag_ in ("KON", "KOUS", "KOUI", "PRELS", "PRELAT"):
        return None

    # Main-clause material can attach directly to the finite verb, or to its
    # non-finite predicate after the comma. Do not count the relative subtree.
    resumes_main_clause = any(
        token.head == finite
        or (
            token.head.i > tokens[close].i
            and token.head.tag_ in ("VVPP", "VAPP", "VVINF", "VAINF", "VMINF")
            and token.head.head == finite
        )
        for token in tail
    )
    # The German model sometimes attaches a final separable particle to the
    # earlier relative verb despite the closing comma (e.g. "... wohnt, morgen an").
    resumes_with_particle = finite.tag_ == "VVFIN" and tail[-1].tag_ == "PTKVZ"
    return tokens[close].i if resumes_main_clause or resumes_with_particle else None


def starts_extraposed_infinitive(tokens_after_comma: List[Token]) -> bool:
    """Recognize a comma-delimited zu-infinitive even if nouns precede the verb."""
    if not tokens_after_comma:
        return False
    first_id = tokens_after_comma[0].i
    last_id = tokens_after_comma[-1].i
    for token in tokens_after_comma:
        if token.tag_ != "VVIZU" and not (
            token.tag_ in ("VVINF", "VAINF", "VMINF")
            and any(child.tag_ == "PTKZU" or child.dep_ == "pm" for child in token.children)
        ):
            continue
        subtree = [child.i for child in token.subtree if not child.is_punct]
        if subtree and min(subtree) == first_id and max(subtree) <= last_id:
            return True
    return False


def detect_clause_type(
    tokens: List[Token], non_punct_tokens: List[Token], clause_type: str, has_main_finite_verb: bool
) -> Tuple[bool, bool, List[Token]]:
    # Determine Clause Verb Order & Type
    is_infinitiv = False
    is_subordinate = False
    connector_tokens: List[Token] = []

    # Check for infinitive with zu
    zu_tokens = [t for t in tokens if t.tag_ == "PTKZU" or t.dep_ == "pm" or t.text.lower() == "zu"]
    inf_verbs = [
        t
        for t in tokens
        if t.tag_ in ("VVINF", "VAINF", "VMINF") or (t.pos_ in ("VERB", "AUX") and "Inf" in t.morph.get("VerbForm", []))
    ]
    has_finite_verb = any(
        t.tag_ in ("VVFIN", "VAFIN", "VMFIN") or (t.pos_ in ("VERB", "AUX") and "Fin" in t.morph.get("VerbForm", []))
        for t in tokens
    )

    if (zu_tokens and inf_verbs) or any(t.tag_ == "VVIZU" for t in tokens):
        # Only set is_infinitiv if explicit or if the span has no finite verbs
        if clause_type in ("infinitivgruppe", "infinitiv") or not has_finite_verb:
            is_infinitiv = True
            first_word = non_punct_tokens[0].text.lower() if non_punct_tokens else ""
            if first_word in INFINITIVE_CONNECTORS:
                connector_tokens = [non_punct_tokens[0]]

    # Check for subordinate conjunction / relative pronoun / question word at the beginning
    if not is_infinitiv and not has_main_finite_verb:
        for idx, t in enumerate(non_punct_tokens[:3]):
            w_lower = t.text.lower()
            if t.tag_ in ("KOUS", "KOUI") or w_lower in SUBORDINATING_CONJUNCTIONS:
                is_subordinate = True
                connector_tokens = [t]
                break
            elif t.tag_ in ("PRELS", "PRELAT") or (t.dep_ in ("rc", "re") and idx == 0):
                is_subordinate = True
                connector_tokens = [t]
                break
            elif t.pos_ == "ADP" and idx == 0 and len(non_punct_tokens) > 1:
                next_tok = non_punct_tokens[1]
                if next_tok.tag_ in ("PRELS", "PRELAT") or next_tok.text.lower() in RELATIVE_PRONOUNS:
                    is_subordinate = True
                    connector_tokens = [t, next_tok]
                    break
            elif t.tag_ in ("PWAV", "PWS") or (w_lower in INTERROGATIVE_WORDS and t.dep_ != "ROOT"):
                fin_verbs = [v for v in tokens if v.tag_ in ("VVFIN", "VAFIN", "VMFIN")]
                if fin_verbs and fin_verbs[-1].i > t.i:
                    is_subordinate = True
                    connector_tokens = [t]
                    break

    # If explicit clause_type override provided
    if clause_type in ("konjunktionalsatz", "relativsatz", "nebensatz", "subordinate"):
        is_subordinate = True
        is_infinitiv = False
    elif clause_type in ("infinitivgruppe", "infinitiv"):
        is_infinitiv = True
        is_subordinate = False
    elif clause_type in ("hauptsatz", "main"):
        is_subordinate = False
        is_infinitiv = False

    return is_infinitiv, is_subordinate, connector_tokens


def allocate_infinitiv_fields(
    tokens: List[Token], connector_tokens: List[Token]
) -> Tuple[str, List[Token], List[Token], List[Token], List[Token], List[Token], str]:
    mf_tokens: List[Token] = []
    nf_tokens: List[Token] = []
    vf_tokens: List[Token]
    # === 1. INFINITIVGRUPPE ===
    sentence_type = "Infinitiv"
    vf_tokens = []
    lk_tokens = connector_tokens

    rk_candidates = [
        t
        for t in tokens
        if t.tag_ in ("PTKZU", "VVINF", "VAINF", "VMINF", "VVIZU") or t.dep_ == "pm" or t.text.lower() == "zu"
    ]
    rk_candidates = sorted(rk_candidates, key=lambda x: x.i)

    if rk_candidates:
        rk_first_id = rk_candidates[0].i
        rk_last_id = rk_candidates[-1].i
        rk_tokens = [
            t
            for t in tokens
            if rk_first_id <= t.i <= rk_last_id and (t in rk_candidates or t.pos_ in ("VERB", "AUX", "PART"))
        ]
    else:
        rk_tokens = []

    lk_ids = {t.i for t in lk_tokens}
    rk_ids = {t.i for t in rk_tokens}
    min_rk_id = min(rk_ids) if rk_ids else len(tokens)
    max_rk_id = max(rk_ids) if rk_ids else -1

    for t in tokens:
        if t.i in lk_ids or t.i in rk_ids:
            continue
        if t.i < min_rk_id:
            if t.i not in lk_ids:
                mf_tokens.append(t)
        elif t.i > max_rk_id:
            nf_tokens.append(t)

    bracket_desc = "Infinitiv-Klammer (zu + Infinitiv)"

    return sentence_type, vf_tokens, lk_tokens, mf_tokens, rk_tokens, nf_tokens, bracket_desc


def allocate_subordinate_fields(
    tokens: List[Token], non_punct_tokens: List[Token], connector_tokens: List[Token]
) -> Tuple[str, List[Token], List[Token], List[Token], List[Token], List[Token], str]:
    mf_tokens: List[Token] = []
    nf_tokens: List[Token] = []
    vf_tokens: List[Token]
    # === 2. SUBORDINATE CLAUSE (VL / Verbletzt) ===
    sentence_type = "VL"
    vf_tokens = []

    if connector_tokens:
        lk_tokens = connector_tokens
    else:
        lk_tokens = [non_punct_tokens[0]] if non_punct_tokens else []

    all_verbs_in_clause = [
        t for t in tokens if t.pos_ in ("VERB", "AUX") or t.tag_ in ("PTKVZ", "PTKZU") or t.dep_ in ("svp", "pm")
    ]
    if all_verbs_in_clause:
        last_verb = all_verbs_in_clause[-1]
        cluster = [last_verb]
        for v in reversed(all_verbs_in_clause[:-1]):
            if abs(v.i - cluster[-1].i) <= 2:
                cluster.append(v)
            else:
                break
        cluster = sorted(cluster, key=lambda x: x.i)
        rk_first_id = cluster[0].i
        rk_last_id = cluster[-1].i
        rk_tokens = [t for t in tokens if rk_first_id <= t.i <= rk_last_id]
    else:
        rk_tokens = []

    lk_ids = {t.i for t in lk_tokens}
    rk_ids = {t.i for t in rk_tokens}
    min_rk_id = min(rk_ids) if rk_ids else len(tokens)
    max_rk_id = max(rk_ids) if rk_ids else -1

    for t in tokens:
        if t.i in lk_ids or t.i in rk_ids:
            continue
        if t.i < min_rk_id:
            if t.i not in lk_ids:
                mf_tokens.append(t)
        elif t.i > max_rk_id:
            nf_tokens.append(t)

    bracket_desc = "Nebensatz-Klammer (Subjunktor ... Verbkomplex)"

    return sentence_type, vf_tokens, lk_tokens, mf_tokens, rk_tokens, nf_tokens, bracket_desc


def to_text(toks: List[Token]) -> str:
    if not toks:
        return ""
    res: List[str] = []
    for t in toks:
        if t.is_punct and t.text in (",", ".", "!", "?", ";", ":") and res:
            res[-1] = res[-1] + t.text
        else:
            res.append(t.text)
    return " ".join(res).strip()


def build_field_texts(
    vf_tokens: List[Token],
    lk_tokens: List[Token],
    mf_tokens: List[Token],
    rk_tokens: List[Token],
    nf_tokens: List[Token],
) -> Dict[str, str]:
    field_texts = {
        "vorfeld": to_text(vf_tokens),
        "linke_klammer": to_text(lk_tokens),
        "mittelfeld": to_text(mf_tokens),
        "rechte_klammer": to_text(rk_tokens),
        "nachfeld": to_text(nf_tokens),
    }
    return field_texts


def build_topology_result(
    vf_tokens: List[Token],
    lk_tokens: List[Token],
    mf_tokens: List[Token],
    rk_tokens: List[Token],
    nf_tokens: List[Token],
    field_texts: Dict[str, str],
    sentence_type: str,
    bracket_desc: str,
    clause_type: str,
    format_token_dict: Callable[[Any], Dict[str, Any]],
) -> Dict[str, Any]:
    return {
        "vorfeld": [format_token_dict(t) for t in vf_tokens],
        "linke_klammer": [format_token_dict(t) for t in lk_tokens],
        "mittelfeld": [format_token_dict(t) for t in mf_tokens],
        "rechte_klammer": [format_token_dict(t) for t in rk_tokens],
        "nachfeld": [format_token_dict(t) for t in nf_tokens],
        "field_texts": field_texts,
        "sentence_type": sentence_type,
        "bracket_structure": bracket_desc,
        "clause_type": clause_type,
    }


def detect_bracket_structure(
    lk_tokens: List[Token],
    rk_tokens: List[Token],
    mf_tokens: List[Token],
    is_infinitiv: bool,
    is_subordinate: bool,
) -> str:
    has_participle = any(t.tag_ in ("VVPP", "VAPP") for t in (lk_tokens + rk_tokens + mf_tokens))
    has_werden = any(
        t.lemma_.lower() in ("werden", "wurde") or t.text.lower() in ("wurde", "wurden", "wird", "werden")
        for t in (lk_tokens + rk_tokens)
    )
    has_sein = any(
        t.lemma_.lower() in ("sein", "war") or t.text.lower() in ("ist", "sind", "war", "waren")
        for t in (lk_tokens + rk_tokens)
    )
    has_modal = any(
        t.tag_ in ("VMFIN", "VMINF") or t.text.lower() in FINITE_MODAL_AND_AUX_FORMS for t in (lk_tokens + rk_tokens)
    )
    has_sep_pfx = any(t.tag_ == "PTKVZ" for t in rk_tokens)
    has_subjunctive = any(_is_subjunctive_token(t) for t in (lk_tokens + rk_tokens))

    if has_werden and has_participle:
        bracket_desc = "Passiv-Klammer (Vorgangspassiv)"
    elif has_modal and has_participle and has_werden:
        bracket_desc = "Passiv-Klammer mit Modalverb"
    elif has_sein and has_participle:
        bracket_desc = "Passiv-Klammer (Zustandspassiv / Perfekt)"
    elif has_subjunctive:
        bracket_desc = "Konjunktiv-Klammer (Irrealis / Höflichkeit)"
    elif has_modal and (
        has_participle
        or any(t.tag_ in ("VVINF", "VAINF") or t.text.lower() in ("werden", "sein", "haben") for t in rk_tokens)
    ):
        bracket_desc = "Modalverb-Klammer"
    elif has_sep_pfx:
        bracket_desc = "Trennbare-Verb-Klammer (Präfix im RK)"
    elif has_participle:
        bracket_desc = "Perfekt/Plusquamperfekt-Klammer"
    elif is_infinitiv:
        bracket_desc = "Infinitiv-Klammer (zu + Inf.)"
    elif is_subordinate:
        bracket_desc = "Nebensatz-Klammer (Verbletzt)"
    elif rk_tokens:
        bracket_desc = "Zweiteilige Verbklammer"
    else:
        bracket_desc = "Einfache Verbklammer"

    return bracket_desc
