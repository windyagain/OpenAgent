将 JSON 对象数组导出成 CSV 表格，保留中文和嵌套字段。
调用 skill_scripts 查看脚本。使用 run_skill，name 为 table-export，entry 为 export.cjs。args 传入 [输入 JSON 文件名, 输出 CSV 文件名] 的 JSON 字符串，inputs 只列输入文件名。检查输出记录数和文件回执。输入须为对象数组，嵌套对象和数组保留为 JSON 字符串。
