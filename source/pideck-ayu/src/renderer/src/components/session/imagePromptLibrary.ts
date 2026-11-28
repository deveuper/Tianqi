export type ImagePromptCategory = "portrait" | "landscape" | "architecture" | "product" | "illustration" | "story";

export type ImagePromptCard = {
	id: string;
	category: ImagePromptCategory;
	title: string;
	prompt: { zh: string; en: string };
};

export const IMAGE_PROMPT_CATEGORIES: ImagePromptCategory[] = ["portrait", "landscape", "architecture", "product", "illustration", "story"];

export const IMAGE_PROMPT_CARDS: ImagePromptCard[] = [
	{
		id: "cinematic-portrait",
		category: "portrait",
		title: "电影肖像 / Cinematic portrait",
		prompt: {
			zh: "为【人物特征】创作电影感写实肖像。背景为【环境】，采用【光线】与【焦段】构图，表情自然、肤质真实、主体清晰；画面克制，不含文字、水印或多余肢体。",
			en: "Create a cinematic photorealistic portrait of [subject]. Set it in [environment], lit by [lighting], framed with a [lens] look. Keep the expression natural, skin realistic, and subject clear; no text, watermark, or extra limbs.",
		},
	},
	{
		id: "character-sheet",
		category: "portrait",
		title: "角色设定 / Character sheet",
		prompt: {
			zh: "设计【角色】的角色设定图，正面、侧面与背面全身视图并排，服装细节一致，轮廓清楚，干净浅色背景，专业游戏美术设定稿，不要文字和水印。",
			en: "Design a character sheet for [character]: full-body front, side, and back views side by side, consistent outfit details, clear silhouette, clean light background, professional game concept art, no text or watermark.",
		},
	},
	{
		id: "portrait-editorial",
		category: "portrait",
		title: "时尚大片 / Editorial fashion",
		prompt: {
			zh: "拍摄【人物与服装】的时尚杂志大片，地点【场景】，姿势【姿态】，使用【镜头角度】与柔和【光线】，高级配色、真实织物质感、留白构图，不要可读文字。",
			en: "Photograph [person and outfit] for an editorial fashion spread at [location], in [pose]. Use a [camera angle] and soft [lighting], refined color grading, realistic fabric texture, and generous composition; no readable text.",
		},
	},
	{
		id: "wide-landscape",
		category: "landscape",
		title: "电影风景 / Cinematic landscape",
		prompt: {
			zh: "生成【地点】的电影感风景图，时间【时段】，天气【天气】，前景【前景元素】、远景层次分明，采用【镜头角度】，自然光与真实大气透视，宽银幕构图，无文字水印。",
			en: "Create a cinematic landscape of [place] at [time of day] in [weather]. Add [foreground element], layered distant scenery, a [camera angle], natural light, and realistic atmospheric perspective. Widescreen composition, no text or watermark.",
		},
	},
	{
		id: "travel-postcard",
		category: "landscape",
		title: "旅行明信片 / Travel postcard",
		prompt: {
			zh: "制作一张【目的地】旅行明信片风格插画，突出【地标或自然景观】，采用【季节与色调】、清晰前中远景和温暖光线；画面不要排版文字、边框或水印。",
			en: "Create a travel-postcard-style illustration of [destination], featuring [landmark or natural feature]. Use [season and palette], clear foreground/midground/background, and warm light; no lettering, border, or watermark.",
		},
	},
	{
		id: "underwater",
		category: "landscape",
		title: "水下世界 / Underwater scene",
		prompt: {
			zh: "描绘【海洋生物或潜水者】探索水下【地点】，阳光从水面穿透，漂浮颗粒与体积光自然，蓝绿色层次丰富，写实水体折射，主体比例准确。",
			en: "Depict [marine life or diver] exploring [underwater location]. Sunbeams penetrate the surface with subtle particles and volumetric light, rich teal-blue layers, realistic water refraction, and accurate subject proportions.",
		},
	},
	{
		id: "architecture-exterior",
		category: "architecture",
		title: "建筑外观 / Architecture exterior",
		prompt: {
			zh: "呈现【建筑类型】坐落于【环境】中的建筑摄影，采用【视角】和【焦段】，时间【时段】，材料为【材料】，透视线准确，光线自然，建筑比例可信，画面干净无车辆文字水印。",
			en: "Create architectural photography of a [building type] in [setting], viewed from [viewpoint] with a [lens] look at [time of day]. Use [materials], accurate perspective, natural light, and believable proportions; clean scene, no cars, text, or watermark.",
		},
	},
	{
		id: "interior-design",
		category: "architecture",
		title: "室内空间 / Interior design",
		prompt: {
			zh: "设计【房间用途】室内空间，风格【设计风格】，材质【材料】，主色【颜色】，从【机位】观察；自然光、真实尺度、整洁陈设、柔和阴影，避免过度广角变形。",
			en: "Design a [room type] interior in a [design style], using [materials] and a [color] palette, viewed from [camera position]. Natural light, realistic scale, uncluttered furnishing, soft shadows, and no excessive wide-angle distortion.",
		},
	},
	{
		id: "isometric-city",
		category: "architecture",
		title: "等距街区 / Isometric block",
		prompt: {
			zh: "制作【城市或主题】的等距微缩街区，包含【建筑和街道元素】，清晰几何轮廓、统一比例、柔和日光与短阴影，像精致的 3D 场景模型，背景简洁。",
			en: "Create an isometric miniature block themed around [city or concept], with [buildings and street details]. Use crisp geometry, consistent scale, soft daylight, short shadows, and the look of a polished 3D diorama on a simple background.",
		},
	},
	{
		id: "product-hero",
		category: "product",
		title: "产品主视觉 / Product hero",
		prompt: {
			zh: "为【产品】制作高级商业主视觉，产品材质【材质】、颜色【颜色】，置于【台面或环境】，搭配【道具】，使用受控影棚光与清晰轮廓，突出产品本身，不生成商标或文字。",
			en: "Create a premium commercial hero image for [product], with [material] and [color], placed in [setting] with [props]. Use controlled studio lighting and a crisp silhouette; emphasize the product and invent no logos or text.",
		},
	},
	{
		id: "food-photo",
		category: "product",
		title: "美食摄影 / Food photography",
		prompt: {
			zh: "拍摄【菜品】美食照片，摆盘风格【风格】，桌面【材质】，采用【俯拍或近景】、自然窗光与细腻食物质感，背景道具少而协调，色泽真实诱人。",
			en: "Photograph [dish] with [plating style] on a [surface]. Use a [overhead or close-up] view, natural window light, appetizing food texture, and a few coordinated props; keep colors realistic.",
		},
	},
	{
		id: "packaging-mockup",
		category: "product",
		title: "包装样机 / Packaging mockup",
		prompt: {
			zh: "为【品牌品类】设计包装样机，包装结构【盒型或瓶型】，主色【配色】，材质【纸张或表面】，干净影棚背景，正面展示结构和质感；用无意义占位符替代真实品牌文字。",
			en: "Design a packaging mockup for [product category], using a [box or bottle shape], [palette], and [paper or surface finish]. Show the structure clearly in a clean studio scene; use abstract placeholders instead of real brand copy.",
		},
	},
	{
		id: "watercolor-illustration",
		category: "illustration",
		title: "水彩插画 / Watercolor illustration",
		prompt: {
			zh: "绘制【主体与场景】水彩插画，纸张纹理可见，颜料边缘自然晕开，保留适度留白，配色【色彩】，笔触轻盈；不要照片质感或文字。",
			en: "Paint a watercolor illustration of [subject and setting], with visible paper grain, naturally bleeding pigment edges, balanced negative space, a [palette] color scheme, and light brushwork; no photorealism or text.",
		},
	},
	{
		id: "pixel-art",
		category: "illustration",
		title: "像素美术 / Pixel art",
		prompt: {
			zh: "创作【主题】像素美术场景，限制调色板为【颜色数量】种颜色，像素边界整齐，清晰轮廓与层级，画面比例【比例】，避免抗锯齿和模糊。",
			en: "Create a pixel-art scene about [theme] using a limited palette of [number] colors. Keep pixel edges crisp, silhouettes and depth readable, aspect ratio [ratio], with no anti-aliasing or blur.",
		},
	},
	{
		id: "paper-cut",
		category: "illustration",
		title: "纸雕拼贴 / Paper-cut collage",
		prompt: {
			zh: "将【主题】表现为多层纸雕拼贴，使用【颜色】纸张、清晰剪纸轮廓和柔和投影，层次分明、手工质感明显，背景简洁，无文字。",
			en: "Depict [theme] as a layered paper-cut collage using [colors], crisp cut edges, and soft cast shadows. Make the depth clear and handcrafted on a simple background, with no text.",
		},
	},
	{
		id: "storybook-cover",
		category: "story",
		title: "故事绘本封面 / Storybook cover",
		prompt: {
			zh: "创作【故事主题】的绘本封面插画，主角【角色】，发生在【地点】，氛围【情绪】，采用【艺术风格】与有层次的构图；上方预留标题空间，不生成文字或水印。",
			en: "Create a storybook-cover illustration about [story theme], featuring [character] in [place] with a [mood] atmosphere and [art style]. Leave clear title space at the top; generate no text or watermark.",
		},
	},
	{
		id: "fantasy-concept",
		category: "story",
		title: "奇幻概念图 / Fantasy concept",
		prompt: {
			zh: "绘制【奇幻地点或生物】概念图，关键特征【特征】，比例【尺度】，环境细节【细节】，采用【镜头角度】与【色调】，强调可读剪影、可信材质和叙事氛围。",
			en: "Create concept art of [fantasy place or creature], emphasizing [features], [scale], and [environment details]. Use a [camera angle] and [palette], with a readable silhouette, convincing materials, and a strong narrative mood.",
		},
	},
	{
		id: "comic-panel",
		category: "story",
		title: "漫画分镜 / Comic panel",
		prompt: {
			zh: "创作一格漫画分镜：【角色】在【场景】中正在【动作】，镜头为【景别与角度】，情绪【情绪】，黑白网点或【漫画风格】，动态线清楚；气泡留空，不生成文字。",
			en: "Create one comic panel: [character] is [action] in [setting]. Use a [shot size and angle], convey [emotion], and render in [comic style] with clear motion lines; leave speech balloons empty and add no text.",
		},
	},
	{
		id: "studio-headshot",
		category: "portrait",
		title: "影棚证件肖像 / Studio headshot",
		prompt: {
			zh: "为【人物】拍摄简洁专业的影棚头像，肩部以上构图，背景【背景色】，柔和主光和轻微轮廓光，眼神清晰，肤色自然、衣着真实，画面不含文字、水印或过度磨皮。",
			en: "Photograph a clean professional studio headshot of [person], framed from the shoulders up against a [background color]. Use soft key light and subtle rim light, clear eyes, natural skin tone, realistic clothing, and no text, watermark, or excessive retouching.",
		},
	},
	{
		id: "beauty-editorial",
		category: "portrait",
		title: "美妆特写 / Beauty editorial",
		prompt: {
			zh: "拍摄【人物】的美妆编辑大片，妆容重点【妆容】，近景构图，柔和高光展现真实肌肤与妆面细节，背景克制，色彩统一，不出现品牌标志、文字或水印。",
			en: "Create a beauty editorial close-up of [person], highlighting [makeup details]. Use soft specular light to show realistic skin and makeup texture, a restrained background, and a cohesive palette; no brand logos, text, or watermark.",
		},
	},
	{
		id: "family-group",
		category: "portrait",
		title: "温暖合影 / Warm group portrait",
		prompt: {
			zh: "为【人数与关系】拍摄自然合影，地点【场景】，人物之间有真实互动，表情各不相同，光线温暖柔和，确保每个人的脸和手部结构清楚，构图平衡，不重复人物。",
			en: "Photograph a natural group portrait of [people and relationship] at [setting]. Give them genuine interaction and distinct expressions, warm soft light, clear faces and hands, balanced framing, and no duplicated people.",
		},
	},
	{
		id: "business-portrait",
		category: "portrait",
		title: "商务人物形象 / Business portrait",
		prompt: {
			zh: "为【职业或人物】制作可信的商务肖像，穿着【服饰】，置身于【真实工作环境】，姿态放松自信，采用窗边自然光与中性配色，避免刻板握手姿势和虚构文字。",
			en: "Create a credible business portrait of [profession or person], wearing [clothing] in a [realistic workplace]. Use a relaxed confident pose, natural window light, and neutral colors; avoid staged handshakes and invented text.",
		},
	},
	{
		id: "traditional-costume",
		category: "portrait",
		title: "传统服饰人像 / Traditional attire",
		prompt: {
			zh: "描绘身着【传统服饰】的人物肖像，准确呈现【服饰结构与纹样】，姿态【姿态】，背景【环境】，光线柔和、面料纹理清楚，避免混搭时代元素及可读文字。",
			en: "Create a portrait of a person wearing [traditional attire], accurately showing [garment structure and motifs]. Use a [pose] in a [setting], soft light, and clear fabric texture; avoid mixing eras or adding readable text.",
		},
	},
	{
		id: "dynamic-character",
		category: "portrait",
		title: "动作角色照 / Dynamic character pose",
		prompt: {
			zh: "呈现【角色】正在【动作】的全身动态画面，服装与装备细节一致，身体重心合理、四肢数量正确，使用【视角】和动势构图，背景简洁衬托轮廓。",
			en: "Show [character] performing [action] in a dynamic full-body frame. Keep costume and equipment consistent, anatomy and limb count correct, use a [viewpoint] with directional composition, and keep the background clear.",
		},
	},
	{
		id: "misty-forest",
		category: "landscape",
		title: "雾中森林 / Misty forest",
		prompt: {
			zh: "生成【树种或地区】森林清晨景象，薄雾在树干之间分层，潮湿地面有细节，透过树冠的光线克制自然，前景清晰、远处逐渐淡出，不要奇异重复树木。",
			en: "Create an early-morning [tree type or region] forest. Layer light mist between trunks, show detail on the damp ground, and keep canopy light subtle and natural. Use a clear foreground fading into the distance, with no bizarre repeated trees.",
		},
	},
	{
		id: "alpine-sunrise",
		category: "landscape",
		title: "雪山日出 / Alpine sunrise",
		prompt: {
			zh: "描绘【山脉】日出时的雪山全景，山脊层层递远，雪面呈现细腻冷暖变化，天空渐变自然，保留真实地形比例与大气透视，采用宽幅构图。",
			en: "Depict a wide alpine panorama of [mountain range] at sunrise. Layer the ridgelines into the distance, show subtle warm and cool shifts across the snow, and keep the sky gradient, terrain scale, and atmospheric perspective realistic.",
		},
	},
	{
		id: "coastal-cliffs",
		category: "landscape",
		title: "海岸悬崖 / Coastal cliffs",
		prompt: {
			zh: "表现【海岸地点】的悬崖与海浪，镜头从【机位】观察，岩层纹理清晰，浪花尺度可信，天气【天气】，海天交界自然，避免重复波纹和塑料质感。",
			en: "Show the cliffs and surf of [coast]. View them from [camera position], with clear rock strata, believable wave scale, [weather], and a natural horizon; avoid repeated wave patterns and plastic-looking water.",
		},
	},
	{
		id: "night-city",
		category: "landscape",
		title: "雨夜城市 / Rainy night city",
		prompt: {
			zh: "创作【城市街道】雨夜电影场景，湿润路面反射少量霓虹与车灯，远景带轻微雨雾，保留暗部层次和真实曝光，不出现可读招牌、品牌或水印。",
			en: "Create a cinematic rainy-night scene on [city street]. Let the wet pavement reflect restrained neon and headlights, add light rain haze in the distance, preserve shadow detail and realistic exposure, and show no readable signs, brands, or watermark.",
		},
	},
	{
		id: "desert-dunes",
		category: "landscape",
		title: "沙丘纹理 / Desert dunes",
		prompt: {
			zh: "描绘【沙漠】的风成沙丘，低角度阳光勾勒流畅沙脊与细微纹理，远处地平线简洁，色调【色调】，画面安静辽阔，没有脚印或人为设施。",
			en: "Depict wind-shaped dunes in [desert]. Low-angle sunlight traces smooth ridges and fine sand texture, with a simple distant horizon and [palette]. Keep the scene spacious and quiet, without footprints or structures.",
		},
	},
	{
		id: "botanical-macro",
		category: "landscape",
		title: "植物微距 / Botanical macro",
		prompt: {
			zh: "微距拍摄【植物或花朵】，突出【花瓣、叶脉或露珠】细节，背景柔和虚化，侧逆光透出自然颜色，焦点落在主体关键纹理，避免过度锐化。",
			en: "Photograph [plant or flower] in macro, emphasizing [petals, veins, or dew]. Use a softly blurred background and gentle backlight to reveal natural color, focus on the key texture, and avoid oversharpening.",
		},
	},
	{
		id: "urban-facade",
		category: "architecture",
		title: "城市建筑立面 / Urban facade",
		prompt: {
			zh: "拍摄【建筑类型】城市立面，突出【结构特征与材料】，机位保持垂直线准确，日光形成清楚但不过硬的明暗关系，画面边缘整洁，不出现变形窗户或随机文字。",
			en: "Photograph an urban [building type] facade, emphasizing [structural feature and material]. Keep vertical lines accurate, use daylight with clear but gentle contrast, and avoid warped windows or random text.",
		},
	},
	{
		id: "gallery-interior",
		category: "architecture",
		title: "美术馆展厅 / Gallery interior",
		prompt: {
			zh: "呈现【主题】美术馆展厅，空间比例可信，展品之间留有呼吸感，天窗或轨道灯形成均匀照明，墙面与地面材料真实，不生成可读展签。",
			en: "Show a gallery interior about [theme], with believable proportions and generous space between exhibits. Use even skylight or track lighting, realistic wall and floor materials, and no readable exhibit labels.",
		},
	},
	{
		id: "cafe-interior",
		category: "architecture",
		title: "咖啡馆室内 / Cafe interior",
		prompt: {
			zh: "设计【风格】咖啡馆室内，包含【吧台、座位或装饰】，材质温暖、尺度舒适，窗边自然光与局部吊灯协调，采用真实室内摄影视角，桌椅结构完整、无文字水印。",
			en: "Design a [style] cafe interior with [counter, seating, or decor]. Use warm materials, comfortable scale, balanced window light and pendant lamps, and a realistic interior-photography viewpoint; keep furniture intact and omit text or watermarks.",
		},
	},
	{
		id: "landscape-architecture",
		category: "architecture",
		title: "庭院景观设计 / Landscape architecture",
		prompt: {
			zh: "设计【场地】庭院景观，组合【植物、铺装和水景】，步行路径清楚，植物尺度与季节合理，采用【俯视或人视角】，自然光影，避免元素拥挤。",
			en: "Design a landscape for [site], combining [plants, paving, and water]. Keep circulation clear, plant scale and season plausible, use a [top-down or eye-level] view, and avoid clutter.",
		},
	},
	{
		id: "cosmetic-product",
		category: "product",
		title: "护肤品广告 / Skincare campaign",
		prompt: {
			zh: "为【护肤品品类】制作干净的商业广告静物，瓶罐材质【材质】，搭配【水、植物或石材】，使用柔和高光和精确反射，标签留白或抽象处理，不生成品牌名。",
			en: "Create a clean commercial still life for [skincare product]. Use [material] packaging with [water, botanicals, or stone], soft highlights, and controlled reflections. Leave the label blank or abstract; do not invent a brand name.",
		},
	},
	{
		id: "beverage-ad",
		category: "product",
		title: "饮品商业主视觉 / Beverage campaign",
		prompt: {
			zh: "拍摄【饮品】商业主视觉，容器表面有适量冷凝水，搭配【水果或原料】，液体颜色真实，采用【角度】与清爽布光，飞溅效果适度，不出现文字和商标。",
			en: "Create a commercial hero image for [beverage]. Add restrained condensation, [fruit or ingredient] props, realistic liquid color, a [viewpoint], and crisp lighting. Keep splashes controlled and omit text or logos.",
		},
	},
	{
		id: "material-macro",
		category: "product",
		title: "材质纹理微距 / Material texture macro",
		prompt: {
			zh: "以微距方式呈现【材质】表面，突出【纹理特征】，均匀柔光保证细节可读，颜色中性准确，画面无比例尺、接缝或附加物，适合作为材质参考图。",
			en: "Show the surface of [material] in macro, emphasizing [texture feature]. Use even soft light for readable detail and accurate neutral color; omit rulers, seams, and extra objects so it works as a material reference.",
		},
	},
	{
		id: "still-life-overhead",
		category: "product",
		title: "俯拍静物排布 / Overhead still life",
		prompt: {
			zh: "俯拍【主题物品】静物排布，包含【物件清单】，每件物品完整、间距清楚，使用统一色调与柔和阴影，背景【背景材质】，边缘留白，不出现重复物品或文字。",
			en: "Create an overhead still life of [theme], containing [item list]. Keep each object complete and clearly spaced, use a cohesive palette and soft shadows on [background surface], and leave edge padding; no duplicates or text.",
		},
	},
	{
		id: "chinese-ink",
		category: "illustration",
		title: "水墨意境 / Chinese ink painting",
		prompt: {
			zh: "以水墨画表现【主体与场景】，笔触有浓淡干湿变化，留白形成空间，点缀【色彩】，构图疏密有致，保留纸墨质感，不题字、不加印章或水印。",
			en: "Render [subject and setting] as a Chinese ink painting. Vary brush density and dryness, use negative space to create depth, add a restrained [accent color], and balance the composition; no calligraphy, seals, or watermark.",
		},
	},
	{
		id: "gouache-illustration",
		category: "illustration",
		title: "不透明水彩绘本 / Gouache story art",
		prompt: {
			zh: "绘制【主体】的不透明水彩插画，色块饱满、边缘带手绘变化，使用【配色】和清晰剪影，保留纸张颗粒感，画面温暖统一，不含文字。",
			en: "Paint [subject] as a gouache illustration with rich opaque color, gently varied hand-painted edges, a [palette], and readable silhouettes. Keep subtle paper grain and a warm cohesive mood, without text.",
		},
	},
	{
		id: "clay-render",
		category: "illustration",
		title: "黏土 3D 场景 / Clay 3D scene",
		prompt: {
			zh: "将【主题】制作成黏土定格动画风格 3D 场景，形体圆润、手工痕迹细腻，使用【配色】，柔和影棚光和短阴影，构图像微缩模型，不要塑料光泽或文字。",
			en: "Turn [theme] into a clay stop-motion-style 3D scene. Use rounded forms, subtle handmade marks, a [palette], soft studio light, and short shadows. Frame it like a miniature set, without plastic shine or text.",
		},
	},
	{
		id: "flat-vector",
		category: "illustration",
		title: "扁平矢量插画 / Flat vector art",
		prompt: {
			zh: "制作【主题】扁平矢量插画，使用【颜色数量】种主色、简洁几何形状和清楚层级，边缘干净、留白充足，不使用渐变噪点，不生成标签或文字。",
			en: "Create flat vector art about [theme], using [number] main colors, simple geometric shapes, and clear hierarchy. Keep edges crisp and whitespace generous; avoid noisy gradients, labels, and text.",
		},
	},
	{
		id: "low-poly",
		category: "illustration",
		title: "低多边形景观 / Low-poly landscape",
		prompt: {
			zh: "将【地点】表现为低多边形 3D 景观，几何面简洁但地形可辨，采用【色调】与方向性日光，远近层次清楚，适合游戏场景概念图，不加文字。",
			en: "Represent [place] as a low-poly 3D landscape. Keep facets simple but terrain recognizable, use [palette] with directional daylight, preserve depth layers, and make it suitable for game-environment concept art; no text.",
		},
	},
	{
		id: "game-environment",
		category: "story",
		title: "游戏场景概念图 / Game environment concept",
		prompt: {
			zh: "为【游戏类型】设计【地点】场景概念图，视觉焦点【焦点】，设置可探索路径与尺度参照，气氛【情绪】，材质逻辑一致、轮廓可读，画面不含界面文字。",
			en: "Design an environment concept for a [game genre] set in [place]. Establish a [focal point], exploratory paths, and scale cues; use a [mood], consistent material logic, and readable silhouettes, with no interface text.",
		},
	},
	{
		id: "creature-turnaround",
		category: "story",
		title: "生物设定三视图 / Creature turnaround",
		prompt: {
			zh: "设计【生物】角色设定，正面、侧面、背面全身视图保持同一比例，突出【辨识特征】，标注区域留空，背景干净，结构可用于建模参考，不写文字。",
			en: "Design a [creature] character turnaround with full-body front, side, and back views at consistent scale. Emphasize [distinctive features], leave annotation areas blank, use a clean background, and make the structure useful for modeling; no text.",
		},
	},
	{
		id: "prop-design-sheet",
		category: "story",
		title: "道具设计稿 / Prop design sheet",
		prompt: {
			zh: "为【故事或游戏】设计【道具】，展示主视图与关键细节特写，材质【材质】、磨损【程度】，轮廓和结构清楚，视图之间保持一致，背景浅色，无文字。",
			en: "Design a [prop] for [story or game], showing a main view and close-ups of key details. Specify [material] and [wear level], keep the silhouette and construction clear and consistent across views, and use a light background with no text.",
		},
	},
	{
		id: "storyboard-sequence",
		category: "story",
		title: "四格分镜 / Four-panel storyboard",
		prompt: {
			zh: "把【事件】拆成四格连续分镜：建立场景、动作开始、关键变化、结果落点；保持角色造型和空间方向一致，景别有变化，格内不生成对白和文字。",
			en: "Break [event] into four sequential storyboard panels: establish the scene, begin the action, show the turning point, and land on the result. Keep character design and screen direction consistent, vary shot size, and add no dialogue or text.",
		},
	},
	{
		id: "fantasy-map",
		category: "story",
		title: "奇幻地图底图 / Fantasy map base",
		prompt: {
			zh: "绘制【世界观】的奇幻地图底图，包含【地貌、河流与聚落】，地理关系连贯、边缘留白，采用【地图材质风格】，所有地名和标注位置保持空白，不生成乱码。",
			en: "Create a fantasy map base for [world], containing [terrain, rivers, and settlements] with coherent geography and clear margins. Use a [map-making style] and leave all names and label areas blank; generate no gibberish.",
		},
	},
	{
		id: "sci-fi-key-art",
		category: "story",
		title: "科幻宣传主视觉 / Sci-fi key art",
		prompt: {
			zh: "创作【科幻作品】宣传主视觉，主体【角色或飞船】，背景【星球或空间站】，用强烈尺度对比和【色彩方案】建立焦点，保留标题留白，不生成文字、Logo 或水印。",
			en: "Create key art for [science-fiction project], featuring [character or spacecraft] against [planet or station]. Use strong scale contrast and a [color scheme] to establish focus, leave title space, and generate no text, logo, or watermark.",
		},
	},
];

export const IMAGE_PROMPT_ANGLES = [
	{ zh: "正面视角", en: "front view" },
	{ zh: "四分之三视角", en: "three-quarter view" },
	{ zh: "侧面视角", en: "profile view" },
	{ zh: "俯视", en: "top-down view" },
	{ zh: "仰视", en: "low-angle view" },
	{ zh: "广角远景", en: "wide-angle establishing shot" },
	{ zh: "微距特写", en: "macro close-up" },
	{ zh: "背面视角", en: "rear view" },
	{ zh: "越肩视角", en: "over-the-shoulder view" },
	{ zh: "平视", en: "eye-level shot" },
	{ zh: "高机位", en: "high-angle shot" },
	{ zh: "鸟瞰视角", en: "bird's-eye view" },
	{ zh: "虫视仰拍", en: "worm's-eye view" },
	{ zh: "倾斜构图", en: "Dutch angle" },
	{ zh: "极近特写", en: "extreme close-up" },
	{ zh: "中景", en: "medium shot" },
	{ zh: "全身镜头", en: "full-body shot" },
	{ zh: "远景", en: "long shot" },
	{ zh: "主观视角", en: "point-of-view shot" },
	{ zh: "双人镜头", en: "two-shot" },
	{ zh: "35 毫米广角镜头", en: "35mm wide lens" },
	{ zh: "50 毫米标准镜头", en: "50mm standard lens" },
	{ zh: "85 毫米人像镜头", en: "85mm portrait lens" },
	{ zh: "浅景深", en: "shallow depth of field" },
	{ zh: "深焦", en: "deep focus" },
	{ zh: "三分法构图", en: "rule-of-thirds composition" },
	{ zh: "中心对称构图", en: "centered symmetrical composition" },
	{ zh: "引导线构图", en: "leading lines composition" },
	{ zh: "负空间构图", en: "negative-space composition" },
] as const;
