# Pi DeveAgent 本地语音插件

独立 Node 进程使用 sherpa-onnx 1.13.8 和 SenseVoice ONNX 模型。首次在语音设置里点击“安装插件”和“下载当前模型”，录音转写不会自行下载，不会上传音频，不会自动发送转写文本给聊天模型。

支持 INT8（239 MB）、FP32（938 MB）与用户指定的兼容 SenseVoice ONNX / tokens.txt 文件。模型保存在当前安装目录的 `cache/local-voice`，停用与卸载插件保留模型。运行时只属于本插件，未修改官方 Pi 核心或 Electron 依赖。点击更新修复/安装本软件当前支持的插件运行时版本。

实现参考：[DSH SenseVoice provider](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/experimental/speech-to-text-sensevoice)、[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)。模型下载使用 DSH 官方资源清单相同的固定版本、字节数和 SHA-256。
