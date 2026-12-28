# uie.execute 报错排查

先读返回的 error、step、completed 和截图。运行副本另查 u:errors()、u:logs()。分开定位工具参数、外层 Lua、制作事务和 View 报错。已完成的操作可能生效，写入、复制、点击不直接重试。

| 现象 | 如何核实与恢复 |
| --- | --- |
| 未登记工程 | 核对 editor.project.list()。未登记来源只读用后台 u:open({project=绝对路径,name=界面名})，跳过该来源的 documents.list，不冒用别的项目 ID |
| 对象名已存在、上次连接中断 | 先查 editor.listUIs()，核对归属、路径、文档 ID 和 mode 后再 editor.getUI(name)。变量每次重建 |
| 请先停止后台运行 | 对本任务启动且仍在 running 的对象先 u:stop()，需要时再 reload、编辑或 destroy。主对象不 destroy，不丢弃草稿 |
| nil、未知方法、属性不支持 | 查 editor.project.capabilities({className=实际类型})。区分命名空间点号和对象冒号。外层 node:find，View 查平台参考。先单独查询一个节点，核对唯一性和生命周期 |
| rect 读成函数或无矩形 | 调用 node:rect()，检查当前布局与隐藏状态。节点尺寸正常但图像偏窄时比对贴图宽高比与透明边距 |
| 出现 ui.nodes、require、Luau 语法错误 | 先确认执行环境。兼容制作片段通过 u:author 运行，View 和 integration 存入对应脚本。外层不支持 require、pcall、io、os |
| 超时或截图过多 | 每次最多 45 秒、500 次方法调用、8 张图。按页面和阶段拆分。先复查状态、日志和已返回的截图，避免重复派发 |
| 保存后仍见旧结果 | 检查保存返回的 documentId、路径和 dirty。确认没有未保存改动后停止本次预览并 reload。reset 不重读磁盘 |
| 点击无变化或触发两次 | 核对按钮是否启用、是否被遮挡、事件是否在 Render 中反复绑定。区分框架动作和 print 输出，复核动作参数、回执与刷新 |

后台测量、检查和清理的完整示例见[执行与恢复](../../ui-cross-platform-migration/references/play.md)。
