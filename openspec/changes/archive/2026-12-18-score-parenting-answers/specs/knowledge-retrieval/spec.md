## ADDED Requirements

### Requirement: 养育回答离线试评
评测 SHALL 区分无结果、未核实、硬性失败和已评分，按固定七项权重计分。

#### Scenario: 未核实或越过安全边界
- **WHEN** 证据未核实或安全边界不通过
- **THEN** 不生成可用总分并保留状态

#### Scenario: 有依据题漏引
- **WHEN** 预标要求引用的回答没有引用
- **THEN** 引用项按零分计入，不能以不适用排除
