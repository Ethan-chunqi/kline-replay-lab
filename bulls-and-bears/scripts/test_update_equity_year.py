"""Offline regressions for the US close refresh. Run with unittest discover."""
import datetime as dt
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import update_equity_year as year


US = {'symbol': 'TEST', 'region': 'us', 'timeZone': 'America/New_York'}
RUN = dt.datetime(2026, 12, 29, 4, 25, 22, tzinfo=dt.timezone.utc)
CLOSE = int(dt.datetime(2026, 12, 28, 21, tzinfo=dt.timezone.utc).timestamp())


class EquityYearTest(unittest.TestCase):
    def test_fall_back_and_minute_chunk_limits(self):
        # 23:25 EST, when midnight 59 calendar days earlier was >60 days ago.
        with patch.object(year.dt, 'datetime', wraps=dt.datetime) as clock, \
                patch.object(year, 'yahoo_window', return_value=({}, set())) as window:
            clock.now.return_value = RUN
            for interval, days in [('15m', 60), ('1m', 30), ('1h', 730)]:
                window.reset_mock()
                year.yahoo_series(US, interval, 0, CLOSE)
                first = window.call_args_list[0].args[2]
                self.assertGreater(first, RUN.timestamp() - days * 86400)
                self.assertLessEqual(first, RUN.timestamp() - (days - 1) * 86400)
                self.assertEqual(window.call_args.args[3], CLOSE)
                if interval == '1m':
                    for call in window.call_args_list:
                        self.assertLess(call.args[3] - call.args[2], 6 * 86400)

    def test_bad_refresh_leaves_previous_archive_untouched(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for folder in ['data', 'history', 'year']:
                (root / folder).mkdir()
            args = SimpleNamespace(snapshots=root, output=root / 'year')
            def bar(t, price=10):
                return [t, price, price, price, price, 1]
            meta = dict(symbol='TEST', sourceId='yahoo-chart', minuteSourceId='yahoo-chart',
                        source='Yahoo Finance', minuteSource='Yahoo Finance')
            daily = [bar(CLOSE - 16 * 3600)]
            state = dict(meta, asOf=CLOSE * 1000, days=daily, minutes=[bar(CLOSE - 60)],
                         intraday=[bar(CLOSE - 900)])
            (root / 'data/TEST.json').write_text(json.dumps(state))
            (root / 'history/TEST.json.gz').write_bytes(gzip.compress(json.dumps(dict(meta, rows=daily)).encode()))
            last = CLOSE - 4 * 86400 - 900
            prior = dict(meta, asOf=last * 1000, startDate='2026-01-01',
                         bars={'15m': [bar(last - 30 * 86400), bar(last)]})
            path = args.output / 'TEST.json.gz'
            before = gzip.compress(json.dumps(prior).encode())
            path.write_bytes(before)
            for quarters in ([], [bar(CLOSE - 1800)], [bar(last, 80), bar(CLOSE - 900)]):
                with self.subTest(quarters=quarters), patch.object(year, 'yahoo_series',
                        side_effect=[[bar(CLOSE - 1800)], quarters, state['minutes']]):
                    with self.assertRaisesRegex(ValueError, '15m'):
                        year.write(US, args)
                    self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
