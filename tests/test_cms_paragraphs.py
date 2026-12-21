"""Characterization of the paragraph formatter, using only synthetic strings."""
import unittest

from scripts.cms_v05_japanese_paragraphs import paragraphs


class JapaneseParagraphTests(unittest.TestCase):
    def test_single_newlines_normalize_without_inventing_paragraphs(self):
        for value in ("一行目\r\n二行目", "一行目\r二行目", "一行目\n二行目"):
            with self.subTest(value=value):
                self.assertEqual(paragraphs(value), "一行目\n二行目")

    def test_explicit_blank_lines_collapse(self):
        for separator in ("\n\n", "\n\n\n\n", "\n \t\n", "\r\n \t\r\n\r\n"):
            with self.subTest(separator=separator):
                self.assertEqual(paragraphs("前" + separator + "後"), "前\n\n後")

    def test_nonseparator_spaces_are_preserved(self):
        for value in ("", "  前\n\t後 \t", "前\n　\n後"):
            with self.subTest(value=value):
                self.assertEqual(paragraphs(value), value)

    def test_japanese_text_and_punctuation_are_preserved(self):
        value = "「ここは練習です。」見つけた？　はい！"
        self.assertEqual(paragraphs(value), value)

    def test_formatting_is_idempotent(self):
        self.assertEqual(paragraphs(paragraphs("前\r\n \r\n後。")), "前\n\n後。")

    def test_nonstrings_are_returned_unchanged(self):
        for value in (None, False, 42, b"\r\n", ["合成"], {"合成": "文"}):
            with self.subTest(value=value):
                self.assertIs(paragraphs(value), value)
