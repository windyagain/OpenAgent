CSV 和 TSV 统计分析与报告
先用 list_files 确认输入，read_file 检查列名、单位和缺失项，使用 summarize_table 计算数值列。需要比率时用 calculate 核对分母。只使用真实数据，说明缺失项。用户要求交付文件时调用 write_file 并核对结果。
