// Chinese texts of the page. The key is the English text as it stands in the code; {0} is a value.

/** Texts of app.js, of the presets, and single words that come from the server. */
export const TEXTS = {
  // Frame of the page
  "Models": "模型", "Compare": "对比", "Changes": "变化", "Pages": "页面", "Light": "浅色", "Dark": "深色", "Switch to dark": "切换到深色", "Switch to light": "切换到浅色",
  "{0} · NIM Model Finder": "{0} · NIM Model Finder",
  "Unofficial, not affiliated with NVIDIA. Model list and cards: {0}. Intelligence scores: {1} by Epoch AI, {2}, and {3} with your own key. Model data: NVIDIA and {4}.":
    "非官方项目，与 NVIDIA 无关联。模型列表和模型卡：{0}。智能分数：Epoch AI 的 {1}，{2}；使用你自己的 key 时还有 {3}。模型数据：NVIDIA 和 {4}。",
  "Epoch Capabilities Index": "Epoch Capabilities Index",
  "This could not be loaded": "无法加载",
  "The local server does not answer. Start it again with {0}.": "本地服务没有响应。请用 {0} 重新启动。",
  "Live tests are off, because there is no NVIDIA key yet. Add one under {0} to measure uptime and tool calling.": "实时测试已关闭，因为还没有 NVIDIA key。请在{0}中添加，以测量可用率和工具调用。",
  "NVIDIA refuses the API key. Create a new one at build.nvidia.com and save it under {0}.": "NVIDIA 拒绝了这个 API key。请在 build.nvidia.com 创建新的 key，并在{0}中保存。",
  "Reading the model list, cards and scores for the first time…": "正在首次读取模型列表、模型卡和分数…",
  "Could not read {0}: {1}": "无法读取 {0}：{1}", " (showing data from {0})": "（显示 {0} 的数据）",
  "{0} models, list read {1}.": "共 {0} 个模型，列表读取于 {1}。", "Last test {0}.": "最近一次测试：{0}。", "No tests yet.": "还没有测试。",
  "Automatic tests are running.": "自动测试正在运行。", "Automatic tests are off.": "自动测试已关闭。",

  // Numbers and time
  "{0} s": "{0} 秒", "just now": "刚刚", "{0} min ago": "{0} 分钟前", "{0} h ago": "{0} 小时前", "{0} days ago": "{0} 天前", "today": "今天", "now": "现在",
  "yes": "是", "no": "否", "nothing": "无", "{0} of {1}": "{0}/{1}", "{0} ({1} of {2})": "{0}（{1}/{2}）", "at least {0}": "至少 {0}",
  "1 day": "1 天", "{0} days": "{0} 天", "1 stored value": "1 条已保存的数据", "{0} stored values": "{0} 条已保存的数据",
  "off": "关闭", "every {0} minutes": "每 {0} 分钟", "every hour": "每小时", "every {0} hours": "每 {0} 小时", "daily": "每天", "weekly": "每周", "monthly": "每月",

  // Verdicts
  "Verdict": "结论", "Recommended": "推荐", "Usable with limits": "可用，但有不足", "Usable or better": "可用或更好", "Avoid": "不建议使用", "Not enough data": "数据不足", "Does not fit": "不符合要求",
  "Not rated": "不评级", "ratings are for models called with messages": "只有用消息调用的模型才评级",
  "How the verdict is made": "结论是如何得出的",
  "Recommended means every rule is passed: at least {0} uptime, {1} correct tool calls and {2} finished multi-step tasks, as far as the purpose needs them. ":
    "“推荐”表示通过了全部规则：可用率至少 {0}，工具调用正确率至少 {1}，多步任务完成率至少 {2}（只看该用途需要的项目）。",
  "Usable with limits starts at {0}, {1} and {2}. Below that a model is marked Avoid.": "“可用，但有不足”的下限是 {0}、{1} 和 {2}。低于这些值的模型标为“不建议使用”。",
  "A rate counts only from {0} availability checks, {1} tool tasks and {2} multi-step tasks on. Requests that failed because of our own quota, key or connection are not counted. ":
    "至少有 {0} 次可用性检查、{1} 个工具任务和 {2} 个多步任务，比率才算数。因我们自己的额度、key 或网络而失败的请求不计入。",
  "All limits are in {0}.": "所有界限都在 {0} 中。",

  // Results of requests
  "Correct": "正确", "Timed out": "超时", "Server error": "服务器错误", "Answer cut off by the server": "回答被服务器中断", "Empty answer": "空回答", "Not available": "不可用",
  "Request refused": "请求被拒绝", "Our rate limit": "我们的请求上限", "Key refused": "key 被拒绝", "Our connection": "我们的网络", "Our token limit": "我们的 token 上限",
  "No tool call": "没有调用工具", "Needless tool call": "多余的工具调用", "Wrong tool": "选错工具", "Wrong arguments": "参数错误", "Call written as text": "把调用写成了文字",
  "Wrong answer": "回答错误", "Endless tool calls": "不停调用工具", "Taken out of service": "已被停止服务", "Answered": "已回答",
  "Right now": "当前状态", "Answers": "有回答", "Does not answer": "没有回答", "No answer in time": "超时未回答", "Cannot be called": "无法调用", "Outage": "故障", "Answer cut off": "回答中断",
  "Out of service": "已停止服务", "Answers, {0}": "有回答，{0}", "Slow, {0} s": "很慢，{0} 秒", "{0}, try again": "{0}，请重试", "Address works": "地址可用",
  "tool call correct": "工具调用正确", "tool call: {0}": "工具调用：{0}", "Not tested": "未测试", "No address to test": "没有可测试的地址",
  "In line": "排队中", "Testing…": "测试中…", "Testing, {0}": "测试中，{0}", "running: {0}": "正在运行：{0}",
  "NVIDIA says": "NVIDIA 的说法", "NVIDIA says so; not tested": "这是 NVIDIA 的说法，未经测试", "From NVIDIA's own list of services, not from a test": "来自 NVIDIA 自己的服务列表，不是测试结果",
  "from its own list of services, not from a test": "来自它自己的服务列表，不是测试结果",
  "Running": "运行中", "Starting": "启动中", "Going out of service": "正在停止服务", "Stopped": "已停止", "Faulty": "有故障",

  // How to call
  "How to call": "调用方式", "Shared API": "统一 API", "Own address": "独立地址", "Its own address": "独立地址", "Download only": "仅下载",
  "called with messages at the shared address": "通过统一地址，用消息调用", "called with a text to embed at the shared address": "通过统一地址，用待向量化的文本调用",
  "called at its own address, in its own format": "通过它自己的地址，按它自己的格式调用", "NVIDIA offers no web address for it here": "NVIDIA 在这里没有为它提供网络地址",

  // Tests
  "Call one tool": "调用一个工具", "Pick the right tool, exact arguments": "选对工具，参数准确", "No tool when none is needed": "不需要时不调用工具", "Two dependent lookups, then the answer": "先做两次相关查询，再回答",
  "Availability": "可用性", "Quick test": "快速测试", "Tool calling": "工具调用", "Capabilities": "能力", "Context window": "上下文窗口", "Address check": "地址检查",
  "JSON schema output": "按 JSON schema 输出", "Reads images": "读取图片", "Image input": "图片输入", "Reasoning": "推理", "Several tools at once": "同时调用多个工具", "Obeys a required tool call": "遵守强制工具调用",
  "Context window, at least": "上下文窗口下限", "Output limit": "输出上限", "Free endpoint": "免费端点", "Endpoints": "端点", "Deprecated": "已弃用",
  "Test": "测试", "Test {0}": "测试 {0}", "Test these {0}": "测试这 {0} 个", "Test {0} automatically": "自动测试 {0}", "Test now": "立即测试", "Check the address": "检查地址", "Test everything": "全部测试", "Stop": "停止", "Start": "开始",
  "Tests done": "已完成的测试", " {0} of {1} tests done ": " 已完成 {0}/{1} 个测试 ",
 
  "Add your NVIDIA key under “Keys” first": "请先在“密钥”中添加 NVIDIA key", "To run tests, add your NVIDIA key under “Keys”. ": "要运行测试，请在“密钥”中添加 NVIDIA key。",

  // Sources
  "NVIDIA model list": "NVIDIA 模型列表", "NVIDIA model page": "NVIDIA 模型页面", "NVIDIA catalogue": "NVIDIA 目录", "NVIDIA service list": "NVIDIA 服务列表", "our test": "我们的测试",
  "claimed": "宣称值", "measured": "实测", "at least": "至少", "claimed, not tested": "宣称值，未测试", "sources disagree": "来源不一致", "not known": "未知", "not yet": "尚未测量",
  "not seen": "未出现", "on by default": "默认开启", "can be switched on": "可以开启",

  // Filters
  "Filters": "筛选", "What for": "用途", "Purpose": "用途", "Name": "名称", "Search": "搜索", "Publisher": "发布者", "{0} selected": "已选 {0} 个", "Kind": "类型", "Topic": "主题",
  "Any": "不限", "Any purpose": "不限用途", "Any topic": "不限主题", "Any time": "不限时间", "Any way": "不限方式", "Anything": "不限", "Every kind": "所有类型",
  "Epoch score, at least": "Epoch 分数至少", "Context, at least": "上下文至少", "Uptime, at least": "可用率至少", "Tool calls correct, at least": "工具调用正确率至少", "Multi-step done, at least": "多步任务完成率至少",
  "First token within": "首个 token 不超过", "Tokens per second, at least": "每秒 token 数至少", "Released": "发布日期",
  "Last 30 days": "最近 30 天", "Last 90 days": "最近 90 天", "Last 180 days": "最近 180 天", "Last year": "最近一年",
  "Must be able to": "必须支持", "More": "更多", "Labelled “Free Endpoint”": "标有“Free Endpoint”", "Partner endpoint": "合作方端点", "Can be downloaded": "可以下载",
  "Only values we tested": "只看我们实测的值", "Also show unknown values": "也显示未知的值", "Hide models that cannot be called": "隐藏无法调用的模型",
  "Clear all filters, show only chat model": "清除所有筛选，只显示对话模型",
  "chat": "对话", "embedding": "向量", "rerank": "重排序", "safety": "安全", "translation": "翻译", "decision": "决策", "extraction": "提取", "detection": "检测",
  "code-completion": "代码补全", "image": "图像", "video": "视频", "speech": "语音", "biology": "生物学", "science": "科学",

  // Presets
  "Coding agent": "编程 Agent", "Long sessions with many tool calls over a large code base.": "在大型代码库中长时间工作，并多次调用工具。",
  "Tool-calling agent": "工具调用 Agent", "Automation that has to call the right tool every time.": "每次都必须调用正确工具的自动化任务。",
  "Long documents": "长文档", "Contracts, reports or logs that need a large context window.": "需要大上下文窗口的合同、报告或日志。",
  "Reading images": "读取图片", "Screenshots, photos and scans as input.": "以截图、照片和扫描件作为输入。",
  "Data extraction": "数据提取", "Answers that must fit a JSON schema.": "回答必须符合 JSON schema。",
  "Fast chat": "快速对话", "Short waiting time before the answer starts.": "开始回答前的等待时间短。",
  "Embeddings": "向量", "Vectors for search and retrieval.": "用于搜索和检索的向量。",

  // Keys
  "Keys": "密钥", "Close": "关闭", "Save": "保存", "Checking…": "正在验证…", "Get a key": "获取 key", "Paste the key": "粘贴 key", "{0} key": "{0} 的 key",
  "Saved on this page": "已在页面上保存", "Set by {0}": "由 {0} 设置", "Not set": "未设置", "Needed to test models.": "测试模型时需要。",
  "Optional. Fills the column “AA score”. Free for internal use, not for republishing.": "可选，用于填充“AA 分数”列。免费供内部使用，不得再次公开。",
  "Keys saved here are kept as plain text in {0}, a file only your user account can open. Each key is sent only to its own provider.": "在这里保存的 key 以明文存放在 {0}，只有你的用户账号能打开这个文件。每个 key 只发送给它自己的服务商。",

  // Table
  "Models on NVIDIA NIM": "NVIDIA NIM 上的模型", "Model": "模型", "Auto": "自动", "Epoch score": "Epoch 分数", "AA score": "AA 分数", "no key": "无 key", "Artificial Analysis needs a free key of its own. Add it under “Keys”.": "Artificial Analysis 需要单独的免费 key，请在“密钥”中添加。", "Uptime": "可用率", "Tool calls": "工具调用", "Multi-step": "多步任务", "First token": "首个 token",
  "Tokens/s": "token/秒", "Context": "上下文", "Calls last month": "上月调用次数", "no score": "无分数", "free": "免费", "partner": "合作方", "deprecated": "已弃用", "answer": "次回答", "answers": "次回答",
  "{0} of {1} models": "{1} 个模型中的 {0} 个", "{0} hidden because a filtered value is unknown.": "有 {0} 个因筛选的值未知而隐藏。",
  "{0} of these can only be downloaded, so there is nothing to test.": "其中 {0} 个只能下载，没有可测试的内容。",
  "No model fits these filters. Loosen one of them, or show unknown values.": "没有模型符合这些筛选。请放宽其中一项，或显示未知的值。",
  "Not sorted": "未排序", "Sorted upwards, place {0}": "升序，第 {0} 顺位", "Sorted downwards, place {0}": "降序，第 {0} 顺位", "Clear sorting": "清除排序",
  "Refresh model list": "刷新模型列表", "Reading the list…": "正在读取列表…",
  "Compare {0}": "对比 {0}", "Compare {0} models": "对比 {0} 个模型", "Compare 1 model": "对比 1 个模型", "{0} models are the most that can be compared at once.": "一次最多对比 {0} 个模型。",
  "Select the {0} that succeeded": "选择测试成功的 {0} 个", "Press “Test these” first": "请先点“测试这些”", "The tests are still running": "测试仍在进行",
  "No model passed every test of the last run": "上次测试中没有模型通过全部测试", "All of them are picked already": "它们都已选中", "Picks them for automatic tests. Models picked before stay.": "把它们加入自动测试，之前选择的模型会保留。",
  "Choose the tests": "选择测试项目", "Tests": "测试项目", "Nothing to test.": "没有可测试的内容。",
  "About {0} requests for {1} models, {2} min or more at {3} requests a minute.": "{1} 个模型约需 {0} 个请求；按每分钟 {3} 个请求计算，至少 {2} 分钟。", "A context window can take up to 36 requests.": "测一个上下文窗口最多可能用 36 个请求。",

  // Figures and best model
  "Answering now": "当前有回答", "{0} checked, the rest not tested": "已检查 {0} 个，其余未测试",
  "Smartest that answers": "有回答的模型中最聪明的", "{0} on the Epoch index": "Epoch 指数 {0}", "no scored model has answered yet": "还没有带分数的模型回答过",
  "Fastest answer": "回答最快", "first token in {0}": "首个 token 用时 {0}", "no speed measured yet": "还没有测过速度",
  "Best model for these filters": "符合筛选的最佳模型", "Best for these filters": "符合筛选的最佳选择", "Early result": "早期结果",
  "answered its latest check, {0} of {1} automatic checks so far": "最近一次检查有回答，目前完成 {0}/{1} 次自动检查", "If it fails ": "备选：",
  "Copy": "复制", "Copy model ID": "复制模型 ID", "Copied": "已复制", "Copying is blocked": "无法复制",

  // Models that are gone
  "Taken down by NVIDIA": "已被 NVIDIA 下架", "{0} ended {1}": "{0} 停用于 {1}", "Ask NVIDIA about this name": "向 NVIDIA 查询这个名称", "Asking NVIDIA…": "正在向 NVIDIA 查询…",
  "NVIDIA took {0} down on {1}.": "NVIDIA 已于 {1} 下架 {0}。", "{0} still answers, although it is not in the catalogue.": "{0} 仍有回答，但已不在目录中。",
  "NVIDIA does not know {0}.": "NVIDIA 找不到 {0}。", "NVIDIA answered: {0}": "NVIDIA 的回答：{0}",

  // Automatic tests and stored data
  "Automatic tests": "自动测试", "Off": "已关闭", "No model picked yet": "还没有选择模型", "{0} {1} picked": "已选 {0} 个模型", ", about {0} requests a day": "，每天约 {0} 个请求",
  "{0} of {1} automatic tests done": "自动测试已完成 {0}/{1}", "now testing {0}{1}": "正在测试 {0}{1}", "Waiting for the next test": "等待下一次测试",
  "Next check in less than a minute": "不到 1 分钟后进行下一次检查", "Next check in {0} min": "{0} 分钟后进行下一次检查",
  "Intervals and stored data": "间隔和已保存的数据", "Add these {0}": "加入这 {0} 个", "Remove all": "全部移除",
  "All filters": "全部筛选", "Fewer filters": "收起筛选", "Remove the filter {0}": "移除筛选：{0}", "Address": "地址",
  "Nothing to recommend yet": "暂无推荐", "No model with these filters answered its latest check. Test them to find out.": "符合筛选的模型中，没有一个在最近一次检查中回答。测试一下就知道。",
  "Picked": "已选", "Not picked": "未选", "Show only these models": "只显示这些模型", "Remove {0}": "移除这 {0} 个",
  "Remove failing ({0})": "移除持续失败的模型（{0}）", "No picked model failed its last {0} automatic checks": "已选模型中，没有最近 {0} 次自动检查全部失败的", "Failed the last {0} automatic checks or more": "最近至少 {0} 次自动检查全部失败",
  "Failed the last {0} automatic checks or more: {1}. Stop testing automatically? Stored results are kept.": "最近至少 {0} 次自动检查全部失败：{1}。不再自动测试吗？已保存的结果会保留。", "Pick models in the Auto column first": "请先在“自动”列选择模型",
  "Capabilities and context": "能力和上下文", "Keep results for": "结果保留时间", "Cancel": "取消", "Delete": "删除", "Delete and save": "删除并保存",
  "Keeping {0} deletes {1}. This cannot be undone.": "只保留 {0} 会删除 {1}，无法恢复。",
  "Only {0} availability checks fit into {1}, and a verdict needs {2}.": "{1} 内只能完成 {0} 次可用性检查，而得出结论需要 {2} 次。",
  "Without availability checks there is no uptime and no verdict.": "没有可用性检查，就没有可用率和结论。",
  "Tool-calling results expire before the next test.": "工具调用的结果会在下次测试之前过期。",
  "Measured capabilities and context windows expire before the next test.": "实测的能力和上下文窗口会在下次测试之前过期。",
  "{0}. Older ones are deleted by themselves, and so are models a day after they leave NVIDIA's list.": "{0}。更早的会自动删除；模型从 NVIDIA 列表消失一天后，也会自动删除。",
  "Delete all {0} of all models? This cannot be undone.": "删除所有模型的全部 {0}吗？此操作无法恢复。", "Delete all results": "删除全部结果",
  "Delete all results of this model? This cannot be undone.": "删除这个模型的全部结果吗？此操作无法恢复。", "Delete results": "删除结果",

  // Compare and changes
  "Tick up to {0} models in the Compare column of {1}. While none is ticked, the models picked for automatic tests are shown here.": "请在{1}的“对比”列勾选最多 {0} 个模型。没有勾选时，这里显示自动测试的模型。",
  "3 hours": "3 小时", "6 hours": "6 小时", "12 hours": "12 小时", "24 hours": "24 小时", "7 days": "7 天", "Period": "时间范围",
  "Models ticked in the Compare column: {0}.": "在“对比”列勾选的模型：{0} 个。", "No model is ticked, so these are the ones tested automatically.": "没有勾选模型，所以显示自动测试的模型。",
  "No model is ticked, so these are the {0} with the highest success rate of the {1} tested automatically.": "没有勾选模型，所以显示 {1} 个自动测试的模型中成功率最高的 {0} 个。",
  "There are no stored tests yet.": "还没有已保存的测试。", "The stored tests begin at {0}; earlier times are grey.": "已保存的测试从 {0} 开始，更早的时间显示为灰色。",
  "Status over time": "状态随时间的变化", "Side by side": "并排对比", "Time": "时间", "succeeded": "成功", "failed": "失败", "no test": "没有测试", "no answer": "没有回答",
  "{0} of {1} succeeded ({2})": "{1} 次中成功 {0} 次（{2}）", "{0}: no test in this period": "{0}：这段时间没有测试", "{0}: {1} of {2} tests succeeded": "{0}：{2} 次测试中成功 {1} 次", "1 test": "1 次测试", "{0} tests": "{0} 次测试",
  "Automatic checks only. Problems of our own quota, key or connection are left out.": "只统计自动检查，不包括我们自己的额度、key 或连接问题。", "automatic checks in this period": "这段时间的自动检查",
  "Success rate": "成功率", "Number of tests": "测试次数", "Average duration": "平均用时", "First token, average": "首个 token，平均", "Tokens per second, average": "每秒 token 数，平均",
  "lowest {0}, highest {1}, {2} {3}": "最低 {0}，最高 {1}，{2} {3}", "published range {0} to {1}": "公布的范围：{0} 到 {1}", "{0} tokens, {1}": "{0} token，{1}", "sources say {0}": "各来源的说法：{0}", "sources say {0} to {1}": "各来源的说法：{0} 到 {1}",
  "Scale from {0} to {1}. The bar is the published range, the mark is the score.": "刻度从 {0} 到 {1}。条形是公布的范围，标记是分数。",  "Remove": "移除",
  "Intelligence (ECI)": "智能分数（ECI）", "Tool-call success": "工具调用成功率", "Multi-step success": "多步任务成功率",
  "First token, slowest 5%": "首个 token，最慢的 5%", "Tokens per second": "每秒 token 数",
  "Models that came or went, and values that changed in a source or in our own tests.": "新增或消失的模型，以及在来源或我们的测试中发生变化的值。",
  "Nothing has changed since the first reading. That reading is the starting point.": "自首次读取以来没有变化。首次读取是比较的起点。",
  "New on the list": "新加入列表", "No longer offered": "不再提供", "Offered again": "重新提供",

  // One model
  "Page at NVIDIA": "NVIDIA 页面", "No longer offered, last seen {0}": "不再提供，最后出现于 {0}", "labelled “Free Endpoint”": "标有“Free Endpoint”", "partner endpoint": "合作方端点", "can be downloaded": "可以下载",
  "released {0}": "发布于 {0}", "ends {0}": "停用于 {0}", "as “{0}”": "名称为“{0}”", "no published score": "没有公布的分数", "no samples": "没有样本", "no answers yet": "还没有回答",
  "typical of {0}": "{0} 次回答的典型值", "typical, slowest 5% from {0}": "典型值，最慢的 5% 从 {0} 起",
  "Address checks": "地址检查", "{0}, last {1}": "{0}，最近 {1}", "Time to first token, last {0}": "首个 token 用时，最近 {0}", "Claimed and measured": "宣称值与实测值",
  "Tool-calling tasks, last {0}": "工具调用任务，最近 {0}", "Types of error, last {0}": "错误类型，最近 {0}", "Latest problems": "最近的问题", "Use it": "使用示例",
  "When": "时间", "Result": "结果", "Detail": "详情", "Claimed": "宣称", "Measured": "实测", "How it was measured": "测量方式", "Task": "任务", "Everything else": "其他结果", "Error": "错误", "Times": "次数",
  "No test": "没有测试", "Uptime per day. {0} of {1} days have tests.": "每日可用率。{1} 天中有 {0} 天做过测试。", "{0} or more": "{0} 或以上", "less": "更低", "grey: no test": "灰色：没有测试",
  "Show as a table": "以表格显示", "Day": "日期", "Red triangles are failed requests.": "红色三角形表示失败的请求。",
  "Time to first token, {0} answers and {1} failed requests.": "首个 token 用时，{0} 次回答，{1} 次失败的请求。",
  "No automatic checks in this period. Pick the model in the Auto column and start the automatic tests to see a history.": "这段时间没有自动检查。请在“自动”列选中这个模型并开始自动测试，即可看到历史。"
};

/** Reasons of a verdict, from rules.ts. */
export const REASONS = {
  "uptime {0} of {1}": "可用率样本 {0}/{1}", "tool-call success {0} of {1}": "工具调用样本 {0}/{1}", "multi-step success {0} of {1}": "多步任务样本 {0}/{1}",
  "{0}: {1} of {2} needed samples": "{0}：样本 {1}/{2}", "{0}: never succeeded in {1} tries": "{0}：{1} 次尝试均未成功",
  "Context window: {0} (claimed), needs {1}": "上下文窗口：{0}（宣称值），需要 {1}", "Context window: {0} (measured), needs {1}": "上下文窗口：{0}（实测），需要 {1}",
  "Context window: at least {0}, needs {1}": "上下文窗口：至少 {0}，需要 {1}", "Context window: {0} (claimed, not measured)": "上下文窗口：{0}（宣称值，未实测）",
  "Context window: {0} (measured)": "上下文窗口：{0}（实测）", "Context window: {0} (at least)": "上下文窗口：至少 {0}",
  "{0}: {1} ({2} of {3})": "{0}：{1}（{2}/{3}）", "{0}: works in our test": "{0}：在我们的测试中可用", "{0}: does not work in our test": "{0}：在我们的测试中不可用",
  "{0}: not offered": "{0}：不提供", "{0}: claimed, not tested yet": "{0}：宣称支持，尚未测试", "{0}: not known": "{0}：未知",
  "Not labelled as a free endpoint": "没有标为免费端点", "Not known whether it is a free endpoint": "不确定是否为免费端点", "Marked as deprecated": "已标为弃用",
  "Listed, but not available: NVIDIA answered “not found”": "在列表中，但不可用：NVIDIA 回答“找不到”"
};

/** What tests, readings and the server itself report. Longer patterns stand before the shorter ones they contain. */
export const DETAILS = {
  // Choices that are refused
  "suites must name at least one of {0}": "suites 至少要包含以下一项：{0}", "none of these models can take these tests": "这些模型都不能做这些测试", "compare must be a list of models": "compare 必须是模型列表",
  "at most {0} models can be compared": "最多对比 {0} 个模型", "compareHours must be one of {0}": "compareHours 必须是以下之一：{0}", "tests must name at least one of {0}": "tests 至少要包含以下一项：{0}",
  // Tests
  "stopped": "已停止", "no data for {0} ms": "{0} 毫秒内没有数据", "not finished after {0} ms": "{0} 毫秒后仍未完成",
  "HTTP 202: the request was queued and no answer was streamed": "HTTP 202：请求已排队，但没有返回回答", "the stream ended before the answer was complete": "回答尚未完成，数据流就结束了",
  "finished without any content": "已结束，但没有任何内容", "connection dropped before an answer: {0}": "在得到回答前连接中断：{0}", "unexpected answer: {0}": "意外的回答：{0}",
  "the address is there and took our key; it answered {0} because the request was empty": "地址存在，并接受了我们的 key；因为请求是空的，所以回答 {0}",
  "the default answer contains reasoning": "默认的回答包含推理", "the answer reached our token limit": "回答达到了我们的 token 上限", "the call was written as text: {0}": "调用被写成了文字：{0}",
  "answered without calling a tool": "没有调用工具就回答了", "made {0} calls, one was needed": "调用了 {0} 次，只需要一次", "called {0} for a sum": "为一道加法题调用了 {0}",
  "called a tool without a name": "调用了没有名称的工具", "called {0}": "调用了 {0}", "gave up after {0} of 2 lookups": "两次查询只做了 {0} 次就放弃了", "still calling tools after 6 steps": "6 步之后仍在调用工具",
  "returned a tool call": "返回了工具调用", "ok, tool call: {0}": "正常，工具调用：{0}", "no tool call in {0} answers": "{0} 次回答中都没有调用工具",
  "{0} of {1} answered tasks correct, stopped early": "{1} 个已回答的任务中有 {0} 个正确，提前停止", "{0} of {1} answered tasks correct": "{1} 个已回答的任务中有 {0} 个正确",
  "the answer fits the schema": "回答符合 schema", "{0} of {1} answers called both tools at once": "{1} 次回答中有 {0} 次同时调用了两个工具", "a call was made when required": "在强制要求时进行了调用",
  "answered without the required call": "没有进行强制的调用就回答了", "reasoning appeared with {0}": "使用 {0} 时出现了推理", "no reasoning in three different requests": "三种不同的请求中都没有推理", "nothing conclusive": "没有明确结果",
  "a long input was refused: {0}": "长输入被拒绝：{0}", "a long input was accepted, but its size was not reported": "长输入被接受，但没有报告长度", "accepted an input of {0} tokens": "接受了 {0} 个 token 的输入",
  "context: at least {0} tokens": "上下文：至少 {0} 个 token", "context: {0} tokens": "上下文：{0} 个 token", "output limit: {0} tokens, {1}": "输出上限：{0} 个 token，{1}", "output limit: {0} tokens": "输出上限：{0} 个 token",
  "not conclusive: {0}": "没有明确结果：{0}", "the gateway refuses inputs of this size": "网关拒绝这么长的输入",
  "the server accepts any max_tokens; a long input is needed to find the limit": "服务器接受任何 max_tokens；需要长输入才能找到上限", "not found within {0} requests": "{0} 个请求内没有找到",
  "every max_tokens value was refused": "所有 max_tokens 值都被拒绝", "the largest accepted max_tokens, independent of the prompt": "可接受的最大 max_tokens，与提示词长度无关",
  "found a boundary, but the prompt size was not reported": "找到了界限，但没有报告提示词长度", "largest accepted max_tokens {0} plus {1} prompt tokens": "可接受的最大 max_tokens {0}，加上 {1} 个提示词 token",
  "this is not an address of NVIDIA's API": "这不是 NVIDIA API 的地址", "this model has no address to check": "这个模型没有可检查的地址", "NVIDIA offers no web address for this model": "NVIDIA 没有为这个模型提供网络地址", "this test needs a chat model": "这项测试需要对话模型",

  // Readings
  "HTTP {0} from {1}": "{1} 返回 HTTP {0}", "the model list has no valid names": "模型列表中没有有效名称", "the catalogue index names no models": "目录索引中没有模型", "the catalogue search returned no cards": "目录搜索没有返回模型卡",
  "the function list is empty": "服务列表是空的", "no NVIDIA section found": "没有找到 NVIDIA 部分", "no scores found in the download": "下载的文件中没有分数", "no scores found in the answer": "回答中没有分数",

  // Refusals of the local server
  "unknown host name": "未知的主机名", "requests from other websites are refused": "拒绝来自其他网站的请求", "send application/json": "请发送 application/json", "too much data": "数据过多", "not valid JSON": "不是有效的 JSON",
  "minContext must be a whole number": "minContext 必须是整数", "sort must be one of {0}": "sort 必须是以下之一：{0}", "unknown model: {0}": "未知模型：{0}", "unknown model": "未知模型",
  "give a name of the form publisher/model": "请按 publisher/model 的格式填写名称", "there is no NVIDIA key yet": "还没有 NVIDIA key", "unknown kind of key": "未知的 key 类型", "this does not look like a key": "这看起来不像一个 key",
  "the provider refuses this key, so it was not saved": "服务商拒绝了这个 key，所以没有保存", "the key could not be checked just now, so it was not saved": "暂时无法验证这个 key，所以没有保存", "this model is in the catalogue already": "这个模型已在目录中",
  "models must be a list of model names": "models 必须是模型名称的列表", "possible tests for {0}: {1}": "{0} 可以进行的测试：{1}", "preset must be one of {0}": "preset 必须是以下之一：{0}", "on must be true or false": "on 必须是 true 或 false",
  "pick at least one model first": "请先选择至少一个模型", "not found": "找不到", "watch must be a list of models that can be tested automatically": "watch 必须是可以自动测试的模型列表",
  "{0}: this interval is not possible": "{0}：不支持这个间隔", "keepDays must be one of {0}": "keepDays 必须是以下之一：{0}"
};
