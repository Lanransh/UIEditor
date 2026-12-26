# 蛋仔 View 架构验收记录

按[实施方案第 7 节](蛋仔UI对齐Roblox的View架构与接入方案.md#7-实施顺序与验收)记录。以下设计与测试针对 Egg_Z1。正式地图未交付新版脚本。

## 验收范围

| 阶段 | 已验证 | 限制 |
| --- | --- | --- |
| 1 框架 | 加载 Egg_Z1 的 FXObject、FCPlayerCompClass、FCUICompClass 及两份页面源码，在模拟玩家和画布上验证同时注册、独立查找、重名拒绝、初始化失败释放、移除和重新挂载 | 真实 EuiManager 根节点下的画布层级、就绪和重生失效仍需 SE 试玩 |
| 2 模板与宿主 | 新建页继承 CUIView，旧独立表继续按原协议预览。首次渲染一次，重复就绪不重复绑定，隐藏后重开刷新，析构可重入。旧 Kit 能力不足时拒绝新版。隔离安装包重开既有工程副本，五份修改过的随包指南与源码一致 | v1 按新模板的前五行声明校验，暂只支持即时显隐。旧版应用无法预览迁移后的脚本 |
| 3 交付 | 模拟 SE 单页首次写入 2 个脚本，追加图鉴的双页批次写入 1 个，原样重复 0 个。两页从旧协议一起迁移写入 3 个，之后单独改图鉴仅写 1 个。覆盖路径、同名、外部修改、混合协议、中断恢复、缺框架和旧任务快照回放 | Kit 只允许已审核的 v1 公共类摘要。未知或不兼容版本停止交付。多文件不是原子事务，暂停后依赖原任务恢复 |
| 4 重生 | 通过 UIEditor 制作接口只更新两份脚本，保存重开，35 个设计节点。独立关闭皮肤保留，CloseMark 为空且隐藏。预览三次开关后，未达标点击无动作，跳过、重生各发一次，完成后禁用 | 真实重生、钻石结算、业务类与玩家注册未接入 |
| 5 图鉴 | 同一接口保存重开，72 个设计节点。预览克隆后 124 个节点，重复打开复用 Row4，领取 demo_1 一次，重复点击无动作。安装包中 WeaponList 纵向范围 424，实际滚动到 100。停止两页预览后设计内容不变 | 真实图鉴画布归属未确认，SE 列表滚动与生命周期未验 |

## 本地源码摘要

以下为交付前 SHA-256，不代表地图读回。

| 文件 | 摘要 |
| --- | --- |
| CUIView.lua | `96f131d8ba34a5f17d31868df36dae17a5fa70bfcd9ce4c439399dbe73956d51` |
| RebirthUI.view.luau → CRebirthView.lua | `d843692778b1909e26a576850f8a522a8b731bc3e2826d979192f0140e4e838b` |
| CollectionUI.view.luau → CCollectionView.lua | `03b60b1713ed00094ff7c6899fea863c654042cf9416405b33d15c75f168a7bc` |

迁移前已备份两页交互与模拟源码。回退时先核对当前摘要和编辑状态，按页面通过 uie.scripts.set 同时恢复原来的两份脚本并保存重开。回退设计不改变地图或已冻结任务。

## 回归和构建

最后一次回归中，UIEditor 的 eggy.test.ts 与 eggy-export.test.ts 共 26 项通过，包含真实 FX 源码用例。Kit 的 tests/eggy_connector 共 107 项通过，包含旧账本回放和新版包内源码对接，另有一条 Starlette 测试客户端弃用警告。

- UIEditor 的 `npm run test:skins` 通过 33 项和桌面冒烟，含 REBIRTH_UI_FILE 指定的静态初值检查。后补的 EGGY_FRAMEWORK 用例加载真实组件源码。文档 `npm run test:docs` 通过 23 项。旧协议 `node tests/eggy-export-smoke.mjs` 通过。上述导出窗口使用模拟 Kit。
- `npm run package` 隔离打包。设置 EGGY_WORKSPACE 为 Egg_Z1 的 UIEditorWorkspace 路径、UIE_EXE 为新版程序，执行 `node tests/eggy-view-smoke.mjs`。在独立工程副本上用正式制作和预览接口检查指南、点击、滚动及截图。
- Kit 前端 `npm --prefix frontend run build` 通过。连接器用后端虚拟环境执行 `python -X utf8 -m pytest tests/eggy_connector -q`。REBIRTH_LEDGER 指向旧任务账本，UIE_EGGY_HOST 指向新版包内 native-bin/eggy.lua，EGGY_WORKSPACE 指向 Egg_Z1 的 UIEditorWorkspace。仅测试目录写入，地图调用、上传和回收均模拟。并行 pytest 会共用仓库临时目录，应串行执行。

## 正式验收待办

只读检查地图《打造你的剑》`6b28eedb0f14d0214c846eba`，SE 空闲编辑态，保存状态不可用。旧任务均为 waitingSave。

- RebirthUI 旧任务 `63dcdb2b-2543-454d-b1be-9820feae6ec1`，画布 2103598561 在场，旧生成文件与原摘要相符。该回执不含本次迁移。
- CollectionUI 旧任务 `566998df-39d2-4082-90a4-d11e963bc2bd`，原记录画布 1881350997 未出现在正式根画布中，旧回执无脚本摘要。现场存在两张 SGTK 临时画布，均未操作。不能据名称接管、删除或修改记录。

初验时未能操作正式桌面窗口。后续重生单页结果见下。批量、图鉴归属核对、保存退出重开核验和 SE 试玩仍待完成。业务组件及注册入口需要另行授权，禁止注入框架或发布地图。

## 2026-12-26 重生单页正式导出

新版 UIEditor 正式窗口「导出到蛋仔 → 导出 UI 和脚本」提交一次，通过「恢复原任务」续办同一快照。地图《打造你的剑》，任务 `5ea22803-9c20-4e1a-b9f0-aaa5c3cb54c8`，原画布 `2103598561`，最终 `waitingSave`。恢复提示需关注快照版本，投递前后编辑会话一致，revision 均为 1，无未保存修改。

- 11 个图片引用去重为 9 张，复用 7 张，替换 2 张，回收 0 张。现场读回 Close 正常图片与 NormalImage 均为 `custom://0h8mksnk8DixSO3bP`，CloseMark 文本为空且隐藏，ProgressSurface 底图为 `custom://0h8mkulGsNr2R0po5`。图片绑定读回不代表审核通过。
- 2 个脚本写入和读回 SHA-256 一致。CUIView 为 `96f131d8ba34a5f17d31868df36dae17a5fa70bfcd9ce4c439399dbe73956d51`，CRebirthView 为 `d843692778b1909e26a576850f8a522a8b731bc3e2826d979192f0140e4e838b`。
- 适配受管按钮空 PressImage 的特定官方图读回及 SE 延迟属性更新。独立 confirm 阶段核验最终值。图鉴同名冲突提示保留旧图，本次未投递图鉴。未保存或发布地图，未验证重开或试玩。
