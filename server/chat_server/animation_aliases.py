"""chat_server.animation_aliases – Hand-curated synonym strings for
animation matching, adopted from the idea in riko_project
(server/llm/pickers.py: RIKO_EMOTE_ALIASES/RIKO_EXPRESSION_ALIASES).

How it fits together (see animation_match.py):
    1. For each known animation, an "embedding text" is built:
       NOVA_ANIMATION_ALIASES[name]  (if listed here)
       OR automatically from the manifest: description + tags
       OR, if both are missing, the bare (normalized) name.
    2. match_animation() compares the free-form LLM input ONLY against these
       embedding texts - the real, exact animation name (e.g.
       "gesture_waving") is nevertheless always what gets returned.

That is: Nova stays data-driven (new animation -> a new manifest
with description/tags is enough, no code change needed) - this dict is
ONLY meant for fine-tuning names where the manifest
description alone is not enough (mainly because the manifests are German
while the LLM often tags in English - see comments below).

─── HOW TO ADJUST THIS ───────────────────────────────────────────────────
If the log shows that the LLM uses a word for a gesture that matches
the wrong animation (or none at all): simply add the word to the
appropriate line below. Comma-separated, lowercase; mixing German AND
English is explicitly desired (covers both languages the role-play LLM
may drift into).

Example: If Nova writes "[ANIMATION:greeting_shake_hands]" (see log
of 2026-09-10) and that should actually play as waving, add "shake hands"
and "greeting" to the "gesture_waving" line (already done below -
see the comment there).
────────────────────────────────────────────────────────────────────────

Keys MUST be exact animation names from the manifests (see
server_animation/manifests/*.json, field "name").
"""

from __future__ import annotations

NOVA_ANIMATION_ALIASES: dict[str, str] = {
    # --- Greeting / approval ----------------------------------------------
    # "shake hands" and "greeting" are deliberately here instead of under salute: Nova
    # has no handshake animation of its own, waving is the closest
    # greeting gesture. See log of 2026-09-10 (LLM wrote
    # "greeting_shake_hands", which was wrongly matched exactly as it came).
    "gesture_waving": ("wave, waving, hello, hi, greeting, shake hands, handshake, bye"),
    "gesture_thumbsup": ("thumbs up, nice, well done, approve, cool, gj"),
    "gesture_acknowledging": ("nod, nodding, okay, got it, agree, sure, alright"),
    "gesture_salute": ("salute, yes sir, at attention"),
    "gesture_clapping": ("clapping, applause, bravo, well played"),
    # --- Emotional gestures --------------------------------------------------
    "gesture_happy": ("happy, joyful, cheerful, delighted, glad"),
    "gesture_laughing": ("laughing, laugh, giggle, haha, lol, amused"),
    "gesture_angry": ("angry, mad, furious, annoyed, irritated"),
    "gesture_surprised": ("surprised, shocked, startled, wow, whoa, astonished"),
    "gesture_bored": ("bored, boring, meh, yawn, uninterested"),
    # --- Movement / direction --------------------------------------------
    # For movement/direction the manifest description is already unambiguous
    # enough (e.g. "Strafe left"/"Turn right") - only the
    # most obvious English verbs are added here, so that free text
    # phrased in English ("she turns left") matches just as well.
    "gesture_walk": "walk, walking, stroll",
    "gesture_run": "run, running, sprint, hurry, dash",
    "gesture_jump": "jump, jumping, hop, leap",
    "gesture_dance": "dance, dancing, boogie, groove",
    "gesture_turn_left": "turn left, rotate left, face left",
    "gesture_turn_right": "turn right, rotate right, face right",
    "gesture_strafe_left": "strafe left, sidestep left, step left",
    "gesture_strafe_right": "strafe right, sidestep right, step right",
    "gesture_strafe_walk_left": "walk left, sidewalk left",
    "gesture_strafe_walk_right": "walk right, sidewalk right",
    "gesture_sit_to_stand": "stand up, get up, rise",
    "gesture_stand_to_sit": "sit down, take a seat",
    "gesture_sleeping": "sleep, sleeping, nap, tired, exhausted",
}
