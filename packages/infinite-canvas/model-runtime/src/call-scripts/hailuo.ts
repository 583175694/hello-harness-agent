import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";
import { createVideoProtocolScript } from "./video-template.js";

export const hailuoScripts: CallScript[] = [
    {
        id: "hailuo-image",
        name: "MiniMax 协议生图",
        description: "POST /v1/image_generation\nimage-01 / image-01-live；文生图、主体参考生图。",
        logo: "/icons/hailuo.svg",
        capability: "image",
        source: createCallScriptSource("image", String.raw`const {
    model,
    prompt,
    images,
    options,
    utils,
} = params;
const {
    size,
    ratio,
    count,
} = options;
const supportedRatios = [
    "1:1",
    "16:9",
    "4:3",
    "3:2",
    "2:3",
    "3:4",
    "9:16",
    "21:9",
];
const body = {
    model,
    prompt,
    n: Math.min(9, Math.max(1, Number(count) || 1)),
    response_format: "url",
    prompt_optimizer: false,
};
if (size) {
    const [width, height] = size.split("x").map(Number);
    if (
        Number.isInteger(width) &&
        Number.isInteger(height) &&
        width >= 512 &&
        width <= 2048 &&
        height >= 512 &&
        height <= 2048 &&
        width % 8 === 0 &&
        height % 8 === 0
    ) {
        body.width = width;
        body.height = height;
    } else {
        throw new Error("unsupported image size");
    }
} else if (ratio && supportedRatios.includes(ratio.trim())) {
    body.aspect_ratio = ratio.trim();
}
if (images[0]) {
    const imageFile = await utils.toPublicUrl(images[0]);
    body.subject_reference = [
        {
            type: "character",
            image_file: imageFile,
        },
    ];
}
const data = await utils.http.post("/image_generation", body);
if (data?.base_resp && data.base_resp.status_code !== 0) {
    const detail = data.base_resp.status_msg;
    throw new Error(detail ? "image request failed: " + detail : "image request failed");
}
const imageUrls = data?.data?.image_urls;
if (Array.isArray(imageUrls) && imageUrls.length) {
    return imageUrls;
}
const imageBase64 = data?.data?.image_base64;
if (Array.isArray(imageBase64) && imageBase64.length) {
    return imageBase64.map((item) => ({ b64_json: item }));
}
throw new Error("image result missing");`),
    },
    createVideoProtocolScript(
        "hailuo-video",
        "MiniMax 协议视频",
        "/v1",
        "POST {root}/video_generation\n海螺 01 / 02 / 2.3；文生、首尾帧。",
        { logo: "/icons/hailuo.svg" },
        {
            query: String.raw`if (taskId) {
    const state = await utils.request({
        method: "get",
        url: root + "/query/video_generation?task_id=" + encodeURIComponent(taskId),
        headers,
    });
    if (state?.base_resp && state.base_resp.status_code !== 0) {
        return {
            status: "failed",
            message: state.base_resp.status_msg,
        };
    }
    if (state?.status === "Success") {
        const file = await utils.request({
            method: "get",
            url: root + "/files/retrieve",
            headers,
            params: { file_id: state.file_id },
        });
        if (file?.base_resp && file.base_resp.status_code !== 0) {
            return {
                status: "failed",
                message: file.base_resp.status_msg,
            };
        }
        const url = file?.file?.download_url;
        if (!url) {
            return { status: "failed" };
        }
        return {
            status: "completed",
            result: { url },
        };
    }
    if (["Preparing", "Queueing", "Processing"].includes(state?.status)) {
        return { status: "pending" };
    }
    return { status: "failed" };
}`,
            create: String.raw`if (videos.length || audios.length || images.length > 2) {
    throw new Error("SCRIPT_VIDEO_REFERENCES_UNSUPPORTED");
}
const rawDuration = Number(options.seconds);
const inputResolution = typeof options.resolution === "string" ? options.resolution.trim().toUpperCase() : "";
let resolution = "768P";
if (inputResolution === "1080P") {
    resolution = "1080P";
} else if (inputResolution === "512P" && images[0] && /hailuo-02/i.test(model)) {
    resolution = "512P";
}
const duration = resolution === "1080P" ? 6 : Number.isFinite(rawDuration) && rawDuration >= 8 ? 10 : 6;
const data = {
    model,
    prompt,
    duration,
    resolution,
    prompt_optimizer: false,
};
if (images[0]) {
    data.first_frame_image = await utils.toPublicUrl(images[0]);
}
if (images[1]) {
    data.last_frame_image = await utils.toPublicUrl(images[1]);
}
const created = await utils.request({
    method: "post",
    url: root + "/video_generation",
    headers,
    data,
});
if (created?.base_resp && created.base_resp.status_code !== 0) {
    const detail = created.base_resp.status_msg;
    throw new Error(detail ? "video creation failed: " + detail : "video creation failed");
}
return { id: created.task_id };`,
        },
    ),
];
