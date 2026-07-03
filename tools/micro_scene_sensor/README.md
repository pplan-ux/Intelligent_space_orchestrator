# 丁香智场 Campus / Street Micro-Scene Sensor

这个模块是“丁香智场 Campus / Street Micro-Scene Agent”的第一阶段传感器闭环：

```text
真实城市摄像头 / 本地样例图片 / webcam
-> 图像分析
-> SceneSemanticFrame
-> POST /api/scene/semantic/ingest
-> Hub world state
```

第二阶段加入 `--profile` 测试模式，用于稳定构造空场、仅车辆、高人车冲突等 synthetic semantic frame，便于验证 Hub 是否生成虚拟 DeviceCommand。

演示增强加入 `calgary-demo` 双帧播放模式：传感器会从 Calgary Traffic Cameras API 下载两张不同摄像头图片到 `tools/micro_scene_sensor/cache/demo_frames/`，循环切换并更新 Hub world state。该模式默认 `agent_mode=observe_only`，只做感知展示，不会每帧触发 LLM/API。

本地 MP4 演示模式使用服务端本地文件，不做浏览器上传。默认视频路径为：

```text
tools/micro_scene_sensor/input_videos/demo.mp4
```

请把本地演示视频放到这个路径；真实 MP4 文件不要提交到 Git。仓库只保留 `tools/micro_scene_sensor/input_videos/.gitkeep`。

## Once vs Loop

- `run_sensor_once.py`：抓取一张图，分析一次，POST 一帧语义到 Hub。
- `run_sensor_loop.py`：每隔 N 秒重复一次，适合持续观察 world state 更新。

## 运行一次

推荐从仓库根目录运行：

```bash
python -m tools.micro_scene_sensor.run_sensor_once --source sample --hub http://127.0.0.1:8798
```

高风险 synthetic frame：

```bash
python -m tools.micro_scene_sensor.run_sensor_once --source sample --profile high_conflict --hub http://127.0.0.1:8798
```

指定校园点位：

```bash
python -m tools.micro_scene_sensor.run_sensor_once \
  --source sample \
  --profile high_conflict \
  --space-id shuttle_bus_stop \
  --site-name 校园巴士站 \
  --scene-type campus_shuttle_stop \
  --hub http://127.0.0.1:8798
```

可用 profile：

- `detected`：使用 YOLO/fallback 实际分析结果。
- `empty`：构造无行人、无车辆。
- `vehicle_only`：构造只有车辆、无行人，用于验证不会因为无行人而发高风险人车冲突命令。
- `high_conflict`：构造 `person=8, car=10, bus=1`，对应 `pedestrian_level=high`、`vehicle_level=high`、`queue_pressure=high`、`crossing_conflict_risk=high`。

Calgary Traffic Cameras：

```bash
python -m tools.micro_scene_sensor.run_sensor_once --source calgary --hub http://127.0.0.1:8798
```

Calgary 双帧演示首帧：

```bash
python -m tools.micro_scene_sensor.run_sensor_once --source calgary-demo --hub http://127.0.0.1:8798
```

本机 webcam：

```bash
python -m tools.micro_scene_sensor.run_sensor_once --source webcam --camera-index 0 --hub http://127.0.0.1:8798
```

WSL 下 webcam 可能不可用，程序会打印清晰错误并回退到本地 sample 图。

## 循环运行

```bash
python -m tools.micro_scene_sensor.run_sensor_loop --source sample --interval 10 --hub http://127.0.0.1:8798
```

循环发送高风险 synthetic frame：

```bash
python -m tools.micro_scene_sensor.run_sensor_loop --source sample --profile high_conflict --interval 10 --hub http://127.0.0.1:8798
```

Calgary 循环：

```bash
python -m tools.micro_scene_sensor.run_sensor_loop --source calgary --interval 10 --hub http://127.0.0.1:8798
```

Calgary 双帧演示循环，默认 3 秒切换一次并跳过 LLM：

```bash
python -m tools.micro_scene_sensor.run_sensor_loop --source calgary-demo --hub http://127.0.0.1:8798
```

如需低频触发 Agent，可改用 every_n：

```bash
python -m tools.micro_scene_sensor.run_sensor_loop --source calgary-demo --agent-mode every_n --agent-every-n 10 --hub http://127.0.0.1:8798
```

`--agent-mode always` 会每帧允许 Agent/LLM 调用，程序会打印 API credits 提醒。演示场景建议优先使用默认 `observe_only` 或 `every_n`。

本地 MP4 按 7 秒抽 1 帧、最多 3 帧，并由 Hub 端按状态变化决定是否触发 Agent：

```bash
python -m tools.micro_scene_sensor.run_sensor_loop \
  --source video-file \
  --video-path tools/micro_scene_sensor/input_videos/demo.mp4 \
  --frame-interval-sec 7 \
  --max-frames 3 \
  --agent-mode state_change \
  --space-id demo_campus_gate_stop \
  --site-name 校门口候车点 \
  --scene-type campus_gate_or_transit_stop \
  --hub http://127.0.0.1:8798
```

`video-file` 会把抽出的 jpg 保存到 `tools/micro_scene_sensor/cache/video_frames/<run_id>/`，再复用现有 YOLO / SceneSemanticFrame / Hub ingest 链路。视频路径只允许位于 `tools/micro_scene_sensor/input_videos/` 或 `tools/micro_scene_sensor/cache/uploads/`。

按 `Ctrl+C` 可优雅退出。

## 查看 Hub World State

Hub 收到语义帧后，查看示例点位 world state：

```bash
curl http://127.0.0.1:8798/api/agent/world-state/demo_campus_gate_stop
```

也可以打开：

```text
http://127.0.0.1:8798/agent-console
```

## 依赖

需要当前 venv 中已有：

- `requests`
- `pillow`
- `opencv-python-headless`
- `ultralytics`
- `torch` CPU

YOLOv8n 加载或模型文件不可用时，`frame_analyzer.py` 会返回 `fallback_no_yolo`，不会让 sensor 闭环崩溃。

## Hub Payload 兼容性

当前 Hub 的 `ingest_scene_semantic()` 只接受 `message_type` 为空或 `scene_semantic_frame`。因此本模块发送 `scene_semantic_frame`，并在 `scene.protocol_alias` 中记录 `scene.semantic.frame` 作为后续协议别名。

## 演示多源语义融合

默认本地 MP4 只填充视频语义。开启 `--demo-multimodal true` 后，不接真实天气 API 或硬件，而是把演示天气、温湿度、WiFi 人数估计写入 `semantics.weather`、`semantics.environment`、`semantics.occupancy`，并在 `semantics.fusion` 中生成 `risk_modifiers` 与 `action_intensity`：

```bash
python -m tools.micro_scene_sensor.run_sensor_loop \
  --source video-file \
  --video-path tools/micro_scene_sensor/input_videos/demo.mp4 \
  --agent-mode state_change \
  --demo-multimodal true \
  --weather-condition rain \
  --temperature-c 29 \
  --humidity-pct 78 \
  --wifi-people-count 42
```

后续音频、消费、能耗、门禁、机器人反馈等数据可以继续扩展到：

```json
{
  "semantics": {
    "video": {},
    "audio": {},
    "weather": {},
    "environment": {},
    "occupancy": {},
    "commerce": {},
    "energy": {},
    "access_control": {},
    "robot_feedback": {},
    "fusion": {
      "risk_phase": "low|medium|high",
      "state_signature": "...",
      "risk_modifiers": []
    }
  }
}
```
