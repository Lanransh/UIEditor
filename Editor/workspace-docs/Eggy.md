# 蛋仔派对 SE · 从界面设计到原生试玩

所有界面文案直接使用简体中文。设计稿和运行时都要检查按钮、弹窗、空状态、倒计时和错误提示，不添加翻译步骤、语言切换或多语言配置。

## 先确定编辑目标

UIEditor 工程用 eggy-ui 保存可编辑设计。打开“模板参考”，选择组件后保存为项目 UI，保留模板原件。用画布检查布局和触摸，切换横竖屏分辨率，保存并重开。UIEditor 的蛋仔工程当前不支持 MCP 自动化编辑。不要向它发送 Roblox 制作命令，也不要把模板 JSON 直接导入世界编辑器。

## 在世界编辑器中创建

1. 读取本机 eggy-se-ui-dev 和 eggy-se-editor-cli 的当前说明，确认连接的是状态同步编辑器，核对地图、目标画布和已有节点。缺少地图对应关系时先确认。
2. 依照 eggy-editor-eui-ops-se 查询 EUIService 和 EUINode。按父子顺序创建或更新目标组件，名称唯一且稳定。再次执行先查同名节点，检查类型与归属，避免重复创建和覆盖其他内容。
3. EUILayout 负责分组，EUIImage 负责底板。按父容器左下角坐标、锚点、尺寸和适配规则安排子节点。图片使用已核实的 official://image/ 地址。对照设计检查层级、描边、文本裁切和触摸穿透，截取编辑态画面。

UIEditor 内置的 builtin:eggy:stud 是透明平铺预览图，仅用于设计对照。迁移时用已核实的蛋仔纹理替换，缺少合适资源时保留底色、高光和压边，说明差异。不要将内置标识传入原生接口或逐个创建凸点。

## 客户端与试玩

按 eggy-se-eui-dev 处理客户端 Lua。预置控件从本地玩家 PlayerGui.EuiManager:GetRootNode() 取得根节点，再用 FindFirstChild 逐层查找。动态控件通过 World:CreateUnit 创建。初始化时绑定 OnClicked，销毁时清理连接，重复打开不能重复触发。业务请求交给服务端校验，预览只演示状态。

按 eggy-se-eui-playtest 启动试玩，检查正常、禁用、关闭再打开等状态，记录截图和日志，停止本次试玩。分别报告 App 预览、原生节点读回、试玩和真机验证的结果。

网易工坊手册：[界面编辑器基础](https://u5-creator.s3.game.163.com/manual/se/ui_editor/basics.html) · [控件定位与事件](https://u5-creator.s3.game.163.com/manual/se/ui_editor/lua_integration.html)。
