# 资源搜索

派天启通过 Pi 扩展提供三个只读查询。输入的搜索词会发给对应的公共服务，请避免填写密钥、会话内容和私有代码。

| 工具 | 目录 |
|---|---|
| `pi_package_search` | npm 的 `pi-package` 元数据，参见 [Pi 包目录](https://pi.dev/packages) |
| `mcp_registry_search` | [MCP Registry](https://registry.modelcontextprotocol.io/) |
| `image_search` | [Wikimedia Commons](https://commons.wikimedia.org/) 图片、作者和许可信息 |

查询只返回元数据。安装扩展、连接 MCP 服务或使用图片前，请核对来源和许可。

可选的 `discovery.json` 从宿主明确指定的绝对目录 `PI_CODING_AGENT_DIR` 读取。只有列入 `proxyHosts` 的主机才会使用配置的本机 HTTP 代理。代理地址不得包含凭据。没有配置时使用直接连接。

Pi SDK 由宿主提供。兼容测试覆盖 Pi 1.0.3 和 1.7.0，使用模拟目录响应。实际网络访问仍取决于服务和本机设置。
