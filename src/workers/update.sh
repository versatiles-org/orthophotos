#!/bin/sh
# Updates the checkout, for `npm run workers update`. Argument: the folder of the checkout.

enter_checkout "$1"
# A build loads some of its code only when it needs it, so its files mustn't change.
require_idle

git pull --quiet --ff-only || refuse 'git pull failed'
npm install --no-audit --no-fund --loglevel=error || refuse 'npm install failed'
git log -1 --format='%h %s'
