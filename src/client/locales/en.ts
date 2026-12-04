/** English dictionary — key = Chinese source text (gettext style). */
export const en: Record<string, string> = {
  大段粘贴阈值: 'Large-paste threshold',
  侧栏集成: 'Sidebar integration',
  '粘贴达到该字符数时保存为 pastes/ 附件，输入框里只留一行引用。':
    'Pastes reaching this character count are saved as a pastes/ attachment, leaving a single reference in the input.',
  '正在读取 host 配置…': 'Reading host config…',
  '当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 minChars 并重启 dsh':
    'This dsh cannot save the value in the UI — edit minChars in cordis.patch.yml and restart dsh',
  '已自定义；部署默认值 {p1} 字符（cordis.patch.yml）':
    'Customized; deployment default {p1} characters (cordis.patch.yml)',
  '跟随 cordis.patch.yml 的部署默认值': 'Following the cordis.patch.yml deployment default',
  '读取 host 配置超时（dsh 可能刚启动或正忙）——可点「重试」再读一次':
    'Timed out reading host config (dsh may be starting or busy) — click Retry to try again',
  '读取 host 配置失败：': 'Failed to read host config: ',
  未知错误: 'Unknown error',
  'connection 未就绪 —— 刷新页面后重试': 'connection not ready — refresh the page and retry',
  '读取 host 配置失败，正在重试（{p1}/{p2}）…': 'Failed to read host config, retrying ({p1}/{p2})…',
  已恢复部署默认值: 'Restored the deployment default',
  '已保存，立即生效': 'Saved, effective immediately',
  '保存失败：': 'Save failed: ',
  '请输入正整数（字符数）': 'Enter a positive integer (character count)',
  重试: 'Retry',
  保存: 'Save',
  恢复默认: 'Restore default',
  '大段粘贴阈值（字符）': 'Large-paste threshold (characters)',
  '未检测到 dsh-better-sidebar —— 装它后点粘贴卡片会用它的编辑器打开并可直接编辑 pastes/ 文件；dsh 自带的侧栏只能浏览，不能改。':
    'dsh-better-sidebar not detected — install it to open paste cards in its editor and edit pastes/ files directly; the built-in sidebar is view-only.',
  字符: 'characters',
  '{p1} 字符 · ': '{p1} characters · ',
  打开全文: 'Open full text',
  打开: 'Open',
  '从草稿移除（文件保留在 pastes/）': 'Remove from draft (file stays in pastes/)',
  '移除 {p1}': 'Remove {p1}',
  '点击草稿中的 📄 徽标可在侧栏预览全文':
    'Click the 📄 badge in the draft to preview the full text in the sidebar',
  '点击草稿中的 📄 徽标可在侧栏预览（{p1}）':
    'Click the 📄 badge in the draft to preview in the sidebar ({p1})',
  'better-sidebar 打开失败，且当前部署不支持系统打开':
    'better-sidebar failed to open, and this deployment does not support system open',
  '打开失败：': 'Failed to open: ',
  宿主拒绝打开该路径: 'Host refused to open that path',
  'dsh-paste-dock: 草稿已变化，未能移除该引用，请手动删除':
    'dsh-paste-dock: draft changed, could not remove the reference — delete it manually',
  '没装 dsh-better-sidebar（官方侧栏能看，装了能直接编辑）':
    'dsh-better-sidebar not installed (the built-in sidebar is view-only; install it to edit)',
  '知道了，不再提示': 'Got it, do not show again',
  '已保存为 {p1}（{p2} 字符）': 'Saved as {p1} ({p2} characters)',
  '已保存为 {p1}（{p2} 字符），但界面更新失败——文件在，可从侧栏打开':
    'Saved as {p1} ({p2} characters), but updating the UI failed — the file is there, open it from the sidebar',
  '大段粘贴保存失败，已按原样粘贴回输入框':
    'Failed to save the large paste; pasted it back into the input as-is',
  '大段粘贴保存失败，也没能自动插回输入框——内容还在剪贴板，请手动 Ctrl+V 重试':
    'Failed to save the large paste and could not insert it back into the input — the content is still on the clipboard, press Ctrl+V to retry',

  粘贴字节上限: 'Paste byte limit',
  '单个粘贴超过该字节数时拒绝并给出提示，不回填输入框。可填纯字节数，或带单位 K / M（1K = 1024 字节，1M = 1048576 字节，可写小数如 1.5M）；上限 {p1}。':
    'A single paste above this byte count is refused with a notice and never echoed into the input. Enter plain bytes, or a K / M suffix (1K = 1024 bytes, 1M = 1048576 bytes; decimals such as 1.5M are fine); cap {p1}.',
  '当前 {p1}（{p2} 字节）。': 'Currently {p1} ({p2} bytes).',
  '当前 dsh 无法在界面保存该值 —— 请改 cordis.patch.yml 的 maxBytes 并重启 dsh':
    'This dsh cannot save the value in the UI — edit maxBytes in cordis.patch.yml and restart dsh',
  '已自定义；部署默认值 {p1} 字节（cordis.patch.yml）':
    'Customized; deployment default {p1} bytes (cordis.patch.yml)',
  '请输入字节数或带单位的值，如 2097152、512K、2M（上限 {p1}）':
    'Enter a byte count, or a value with a K / M unit such as 2097152, 512K, 2M (cap {p1})',
  '粘贴字节上限（字节或带 K/M 单位）': 'Paste byte limit (bytes, or with a K/M unit)',
  '粘贴内容过大（{p1} 字符，上限 {p2} 字节），未写入输入框——内容仍在剪贴板，可调大字节上限或用 save_paste 保存':
    'Paste too large ({p1} chars, cap {p2} bytes) — not written into the input; content is still on the clipboard. Raise the byte limit or use save_paste.',
  '大段粘贴保存失败，内容过大未回填输入框——内容仍在剪贴板，请调大字节上限或用 save_paste 保存后引用路径':
    'Failed to save the large paste; too large to echo back — content is still on the clipboard. Raise the byte limit or use save_paste and reference the path.',
  '这个文件约 {p1} tokens，读取进对话会占用较多上下文（当前阈值 {p2}）——只是存成附件，不放心可直接引用路径处理':
    'This file is roughly {p1} tokens; reading it back into chat uses a lot of context (current notice threshold {p2}). It was only saved as an attachment — if unsure, just reference the path.',
}
