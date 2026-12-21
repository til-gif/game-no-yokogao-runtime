#!/usr/bin/env python3
"""Normalize explicitly supplied paragraph separators for news copy.

This is presentation only: it normalizes CRLF/CR to LF and whitespace-only
blank lines to one blank line. A single newline remains a single newline. It
never infers paragraph boundaries from sentence punctuation or rewrites prose.
"""
from __future__ import annotations
import re

def paragraphs(text: str) -> str:
 if not isinstance(text,str):
  return text
 normalized=text.replace("\r\n","\n").replace("\r","\n")
 return re.sub(r"\n[ \t]*\n(?:[ \t]*\n[ \t]*)*","\n\n",normalized)
