# Changelog

[中文](CHANGELOG.zh-CN.md)

## 2.1.1 (2027-01-01)

- Fixed: a complete answer no longer counts as a timeout or a broken stream when the server keeps the connection open or drops it after the end of the answer
- Fixed: an address that is not a path on this server, such as `//`, answers 404 instead of an error 500 or a page

## 2.1.0 (2027-01-01)

- A [quick start](QUICKSTART.md) in five steps, from the key to a tested model
- A filter for the models picked for automatic tests, and a button that removes the ones that keep failing
- A new look for every page: the best model at the top, the main filters in one row, bars under the rates, and a badge for each publisher
- Automatic tests can run more often if you choose so: tool calling every 3 hours, capabilities and context every day. Results are kept for 14 days at first
- The Compare page is one table for up to 12 models: a status bar over time next to scores, uptime, tool calling, speed and context window, for the last 3 hours up to 7 days, sorted by one or several columns
- A choice of tests for "Test these", with the number of requests and the shortest time, and a button that picks the models that passed for automatic tests
- The backup models at the top of the page are easier to see, and the smartest and the fastest model have a button that copies the model ID
- Keys on the page: save, check and remove the NVIDIA and Artificial Analysis keys without a restart
- Two columns for intelligence, one for the Epoch AI score and one for the Artificial Analysis score
- A moving bar that shows how far the automatic tests are, or when the next check is due
- Fixed: a picked model that NVIDIA has removed no longer blocks changes to the choice for automatic tests
- Fixed: a pause that the API asks for lasts 10 minutes at most, the page explains a long one, and Stop ends the waiting
- Fixed: a history file that cannot be written fails the test and no longer ends the app
- Fixed: a key with access to only some models is tried on up to five of them before it is called unclear
- Fixed: the command line reads an old model list again, and says so when it can't
- Fixed: on the command line, a complete model name is found even when other names contain it

## 2.0.0 (2026-12-31)

- Every model in NVIDIA's catalogue, read from its pages for machines, with how each one is called and what NVIDIA's own service list says about it
- An address check for models that are not called with messages, and the end date of models that NVIDIA has taken down
- One table with filters for everything the app knows, seven presets, and sorting by one or several columns
- A Test button for each model and for all models that the filters show, with progress and Stop
- Automatic availability, speed, tool-calling and multi-step tests for the models and intervals you choose, off after every start
- Verdicts with reasons, and backups from other publishers
- Results kept for 1 to 30 days, and automatic deletion of old results and removed models
- Intelligence scores from the Epoch Capabilities Index, and optionally from Artificial Analysis with your own key
- Claimed and measured context windows and capabilities side by side
- Change history for models, claims and measurements
- Command line with JSON output
- Page and documentation in English and Chinese
