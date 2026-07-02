# 丁香智场 Campus / Street Micro-Scene Sensor

这个模块是“丁香智场 Campus / Street Micro-Scene Agent”的第一阶段传感器闭环：

```text
真实城市摄像头 / 本地样例图片 / webcam
-> 图像分析
-> SceneSemanticFrame
-> POST /api/scene/semantic/ingest
-> Hub world state
```

当前实现只新增 sensor 侧代码，不修改 Hub、Agent planner、Hermes runtime 或前端。

第二阶段加入 `--profile` 测试模式，用于稳定构造空场、仅车辆、高人车冲突等 synthetic semantic frame，便于验证 Hub 是否生成虚拟 DeviceCommand。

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
