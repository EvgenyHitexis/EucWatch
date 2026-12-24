import re
import unittest
from pathlib import Path

from eucwatch.application import Application

SOURCES = Path(__file__).resolve().parents[1] / "frontend" / "src"
# The page writes a name as the first argument of these calls, or as the `action` of a request body.
POSTED = re.compile(r"(?:\b(?:action|submitAction|enqueue|enqueueWatch)\(\s*|\baction:\s*)'(\w+)'")
# The controller lease answers these itself; they never reach the Application.
ANSWERED_BY_LEASE = {
    "live_discover", "live_select", "live_disconnect",
    "scenario_save", "scenario_review", "scenario_export", "scenario_start", "scenario_step",
}


class PostedActionTests(unittest.TestCase):
    def test_every_action_the_page_posts_is_declared(self):
        posted = {
            name
            for path in SOURCES.rglob("*.ts")
            for name in POSTED.findall(path.read_text(encoding="utf-8"))
        }
        # One name of each way of posting, so the test cannot pass by finding nothing.
        self.assertLessEqual({"stop", "swipe", "alerts_save", "configuration_export", "button_up"}, posted)
        self.assertEqual(set(), posted - set(Application.ACTIONS) - ANSWERED_BY_LEASE)
