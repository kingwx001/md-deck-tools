// POST /api/recognize/yolo：上传承认页截图字节，服务端 YOLO 模型检出卡格框。
// 返回 { data: { width, height, boxes } }（框为原图像素坐标，客户端按比值映射到解码图）。
// 薄壳零文案：限流、校验与中文错误消息在 server/services/yolo-recognize.ts，检框在 yolo-detect.ts。
// 截图会上传到服务端推理（与投影法「零上传」不同），前端只在用户显式选择 YOLO 引擎时才调用。
import { getYoloRecognizeHandler } from "../../../../server/services/yolo-recognize.ts";

export const dynamic = "force-dynamic";

export const POST = (request: Request): Promise<Response> => getYoloRecognizeHandler()(request);
