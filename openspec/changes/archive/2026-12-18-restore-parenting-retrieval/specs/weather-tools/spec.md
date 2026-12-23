## ADDED Requirements

### Requirement: 天气追问的主题边界

系统 SHALL 将穿衣自理与天气穿搭区分，独立养育问题不继承天气工具。

#### Scenario: 自理与换题

- **WHEN** 用户询问依赖穿衣、入园分离或在天气后改问陪读
- **THEN** 不触发天气工具

#### Scenario: 继续询问天气

- **WHEN** 紧接天气问题补充时段或询问穿搭
- **THEN** 在原有授权边界内保留天气工具
