# AI Nexus V1.2

**第一代 · 公开版 / Public release**  |  [更新记录 / Changelog](CHANGELOG.md)

Windows 上的个人多模型协作工作台。可以为不同模型设置名称、头像与工具权限，组织讨论、辩论和任务分工，并在本机管理历史与交付文件。

## 快速开始

1. 准备 Windows x64、Python 3.14 x64 和 Google Chrome。将源码放在有写入权限的独立目录。
2. 双击 **setup.cmd**。首次安装需要联网从 PyPI 获取依赖，并从仓库内的多语言示例生成题库。
3. 双击 **start.cmd** 打开工作台。进入「模型使用」添加自己的模型，或运行 **install-qwen.cmd** 下载可选本地模型。
4. 在「协作中心」选择 Chat、Work 或辩论。使用结束后可运行 **stop.cmd** 停止服务。

## 使用提示

- 首页优先显示待处理事项。点击顶部的模型状态查看连接情况。刚保存的配置可从模型卡片的「…」测试连接。
- 在「设置 → 语言设置」分别选择界面、AI 回复和 Work 文件语言。回复默认跟随提问语言。文件默认跟随回复，也可以指定其他语言。新任务会将语言要求交给模型，导出历史时保留原文。
- 在 Work 中先选参与者，再勾选交付类型。开始前点击底部费用估算查看调用次数和预算，运行时可查看预留、估算和待核金额。实际费用以供应商账单为准。
- 在「历史记录 → 交付文件」可搜索 Word、Excel、PPT 等格式，直接下载单个文件或整个成果包。

## 数据与隐私

运行数据保存在项目下的 data 目录。仅在本机模型设置中填写 API Key。使用云端服务会向所选接口发送请求，并可能产生费用。请按需开启发送预览或纯本地模式。

在「设置 → 数据与隐私」中管理密码、锁定、加密、备份与迁移。数据库加密依赖当前 Windows 用户的密钥。换机前请先导出加密迁移包。使用 backup.cmd 备份，恢复前停止服务并运行 restore.cmd。

「设置 → 数据与隐私 → 本机草稿」默认开启自动保存。首页、普通单聊、已选模型、讨论和工作流草稿按项目保存在本机，由当前 Windows 账户加密保护，每个项目最多 2 MB。隐私对话、会议插话和未提交的弹窗不自动保存。恢复 Work 时需重新确认分工。关闭自动保存或清空草稿会刷新页面，不会删除已有备份。草稿随本机备份保留，不包含在迁移包内。

工程操作仅授权给可信目录。可通过环境变量 NEXUS_PROTECTED_DIRS 指定禁止访问的本地目录，多个绝对路径用分号分隔。

## 开发与贡献

- nexus 包含服务端、模型接口、任务调度和交付逻辑。
- web 包含前端与静态资源，第三方资源的许可和来源见 web/vendor。
- tools 包含启动与题库构建工具。

提交前请核对暂存文件。不要提交密钥、运行数据、个人截图、浏览器资料或备份。报告问题时请先移除个人信息。

## 版权与许可 · Copyright and license

版权 © 2026 AI Nexus 项目各著作权人。保留未明确授予的权利。

Copyright © 2026 AI Nexus copyright holders. All rights not expressly granted are reserved.

本项目采用自定义的 [AI Nexus 源码公开许可证 1.0](LICENSE)。允许免费使用、修改、按条款免费分享、企业内部使用以及出售独立工作成果。将软件本身或修改版商业化，须事先取得相关权利人的书面授权。第三方资源遵循各自许可。

AI Nexus is source-available under the custom [AI Nexus Source Available License 1.0](LICENSE). Free use, modification, free redistribution under the license, internal business use and sales of independent work products are permitted. Commercializing the Software itself or modified versions requires prior written authorization from the relevant rights holders. Third-party materials retain their own licenses.

[商业授权说明与申请方式 · Commercial licensing and inquiries](COMMERCIAL.md)
