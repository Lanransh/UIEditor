# UIEditor · 蛋仔派对世界编辑器工程（SE）

先读 AGENTS.LOCAL.md 和 Docs/Eggy.md。工程自带项目规范与参考资料，技能使用本机安装的蛋仔官方 SE 技能。
- 制作、预览和世界编辑器接入读取 Docs/ui-authoring.md 和 eggy-se-ui-dev。
- 编写 Lua 读取 Docs/coding-standards.md 和 eggy-se-lua-coding。
- 处理文案读取 Docs/chinese-copy.md。玩家可见文案直接写简体中文，不翻译。
按任务打开各技能的 references。编辑画布用 eggy-se-editor-cli 和 eggy-editor-eui-ops-se，客户端用 eggy-se-eui-dev，试玩用 eggy-se-eui-playtest。
操作前核对 project.json 的 mode 为 eggy，并确认 UIEditor 当前工程路径。
若有 styles/Game-DESIGN.md，按它和关联模板确定画风。平台接口与代码规则由上述技能和项目规范决定。

制作或新增 UI 默认用可编辑皮肤。先看同类界面，结合用户主题与风格规范确定层级、布局、配色和外观，再查工程皮肤库。合适就复用，局部变化复制后派生，造型不合适就新建。主题变化优先突出重点区域。
背景、圆角、描边、渐变、Stud、高光、阴影和压边放入皮肤。图标、头像、插画使用项目自有图片，禁止新增 official:// 引用。原生节点保留文字、布局、点击、滚动、输入和进度。普通按钮一张正常图即可，视觉不同才增加状态。
核对绑定、图源和脚本取图，模拟主操作并预览整页，主动调整难读、拥挤或主次不清的区域后复查。旧界面保留任务外内容，报告旧资源位置和导出影响。制作与预览不授权上传或写地图。
