# ETF flow sync (runs on your PC)

GitHub's servers are blocked by Cloudflare at SoSoValue and Farside, so the Daily Market Grade can't fetch Bitcoin ETF
flows by itself. This small script runs on your own Linux PC twice a day, fetches the US spot Bitcoin ETF daily net
flows from your connection and saves them to `grade/etf-flows.json` on GitHub. That starts the
**Daily Market Grade data** workflow, which re-scores the grade with real ETF flows.

Python 3 standard library only — nothing to install with pip.

## Setup (once, about 10 minutes)

1. **GitHub token** (lets the script save that one file):
   GitHub → your picture → *Settings* → *Developer settings* → *Personal access tokens* → *Fine-grained tokens* → *Generate new token*.
   - Expiration: 1 year (set a reminder to renew it)
   - Repository access: *Only select repositories* → `addiserp/signal-dashboard`
   - Permissions → Repository → **Contents: Read and write** (nothing else)
2. **SoSoValue API key:** the same key you saved as the `SOSO_API_KEY` secret.
3. **Install:**
   ```bash
   mkdir -p ~/addis4h-etf && cp etf_sync.py etf_sync.example.ini ~/addis4h-etf/
   cd ~/addis4h-etf && cp etf_sync.example.ini etf_sync.ini && chmod 600 etf_sync.ini
   nano etf_sync.ini                 # paste the two keys
   ```
4. **Test** (changes nothing):
   ```bash
   python3 etf_sync.py --check
   ```
   You should see `SoSoValue: … days` and the last five days of flows. If SoSoValue also blocks your connection,
   it falls back to Farside; if both fail, tell Claude what it printed.
5. **First save:** `python3 etf_sync.py` → `Saved grade/etf-flows.json on GitHub`.
6. **Run it automatically (twice a day):**
   ```bash
   mkdir -p ~/.config/systemd/user && cp etf-sync.service etf-sync.timer ~/.config/systemd/user/
   systemctl --user daemon-reload && systemctl --user enable --now etf-sync.timer
   loginctl enable-linger $USER      # keeps the timer running when you are logged out
   systemctl --user list-timers etf-sync.timer     # shows the next run
   ```
   Logs: `journalctl --user -u etf-sync -n 30`

`etf_sync.ini` holds your keys. Keep it on the PC only — never commit it.
