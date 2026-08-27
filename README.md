# Cantilune Prelude

该项目是一个实验性项目，目标是以最少的代码行数搭建起一个 Agent Orchestration and Observation 的原子性框架，同时基于qwen 0.5b作为Semantic Coprocessor（语义协处理器）用于支撑起整个流程。当该原型验证通过后，会作为核心部分重新加入到 Cantilune 项目中作为整个agent的设计核心。

## Atomic Core

该部分定义了 Agent Orchestration and Observation 的核心，一共包含三个对象和六对关系：

- **对象 (Object)**
    - **责任主体 (Principal)：** 在观测边界内具有稳定身份，并能够对行为的决策、执行、承载、控制、传输或结果归属承担责任的主体。
    - **发生过程 (Activity)：** 在时间中实际发生的一次操作、过程、交互或转换。
    - **实体 (Entity)：** 能够被稳定标识、引用、传输、保存、比较或追溯的内容、消息、请求、结果、配置、状态或产物。
- **关系 (Relation)**
    - **participatesIn(p, a)：** 回答“谁参与了这个过程”，Principal 对 Activity 的发生承担某种责任
    - **informs(a_1, a_2)：** 回答“哪个过程影响了哪个过程”，即前一个 Activity 所产生的信息对后一个 Activity 的发生具有影响
    - **generates(a, e)/uses(a, e)：** 回答“这个过程产生了什么/这个过程使用了什么”，即Activity 的发生使一个新的 Entity 出现，或Activity 的发生依赖、读取、消费或处理了某个 Entity
    - **derivedFrom(e_1, e_2)：** 回答“这个实体来源于什么”，即当前 Entity 的形成依赖于另一个 Entity
    - **attributedTo(e, a)：** 回答“这个实体归责于谁”，即某 Principal 对该 Entity 的形成或存在承担责任
    - **onBehalfOf(p_1. p_2)：** 回答“责任主体之间的联系”，即其中一个责任主体委托了另一个责任主体。

关键字段设计为：

```typescript
type CoreKind =
  | "principal"
  | "activity"
  | "entity";

type CoreRelationKind =
    | "participatesIn"
    | "informs"
    | "onBehalfOf"
    | "attributedTo"
    | "generates"
    | "uses"
    | "derivedFrom";

type Status =
    | "experimental"
    | "stable"
    | "deprecated";

interface SemanticRelationTypeDefinition {
  /** 全局稳定、带命名空间的关系类型标识。 */
  readonly relationTypeId: string;

  /**
   * 当前关系类型所属的 Atomic Core 关系。
   * 决定最基础的方向和 CoreKind domain/range。
   */
  readonly coreRelationKind: CoreRelationKind;

  /** 人类可读名称。 */
  readonly label: string;

  /** 严格的语义定义 */
  readonly description: string;

  /** 更一般的父类型，可为空 */
  readonly parentRelationTypeIds?: readonly string[];

  /** 允许作为 source 的 Semantic Type。*/
  readonly sourceTypeIds?: readonly SemanticTypeId[];

  /** 允许作为 target 的 Semantic Type。*/
  readonly targetTypeIds?: readonly SemanticTypeId[];

  /**
   * 关系实例允许或要求携带的限定信息。
   */
  readonly qualifierSchemaRef?: SchemaRef;

  /** 类型定义本身的治理版本。 */
  readonly version: string;

  /** 关系类型当前的治理状态。 */
  readonly status: Status;

}

interface RelationInstance {
  /**
   * 当前关系实例的全局稳定标识。
   * 不能简单使用 source + target 作为标识，
   * 因为相同端点之间可以存在多条不同关系。
   */
  readonly relationId: string;

  /** 当前关系所属的最具体 Semantic Relation Type。*/
  readonly semanticRelationTypeId: string;

  /**
   * 关系起点 AtomInstance 的标识。
   * 起点和终点方向由 SemanticRelationTypeDefinition
   * 对应的 coreRelationKind 决定。
   */
  readonly sourceAtomId: string;

  /** 关系终点 AtomInstance 的标识。 */
  readonly targetAtomId: string;

  /**
   * 当前具体关系携带的限定信息。
   * 结构由关系类型的 qualifierSchemaRef 验证。
   */
  readonly qualifiers?: Readonly<Record<string, unknown>>;
}

interface AtomInstance {
  /** 当前对象实例的全局稳定标识。 */
  readonly instanceId: string;

  /**
   * 当前对象所属的精确 Semantic Type id
   * 均可通过该标识解析得到。
   */
  readonly semanticTypeId: SemanticTypeId;

  /** 当前具体实例的人类可读名称。 */
  readonly label?: string;

  /**
   * 对当前具体实例的说明。
   *
   * 这不是类型语义定义；
   * 类型语义已经位于 SemanticTypeDefinition.description。
   */
  readonly description?: string;

  /**
   * 当前实例特有的数据。
   *
   * 数据结构由对应 SemanticTypeDefinition.schemaRef 验证。
   */
  readonly attributes?: Readonly<Record<string, unknown>>;
}

interface SemanticTypeDefinition {
  /** 全局稳定、带命名空间的类型标识 */
  readonly typeId: SemanticTypeId;

  /** 它属于 Atomic Core 中的哪一种对象 */
  readonly coreKind: CoreKind;

  /** 人类可读名称 */
  readonly label: string;

  /** 严格的语义定义 */
  readonly description: string;

  /** 更一般的父类型，可为空 */
  readonly parentTypeIds?: readonly SemanticTypeId[];

  /** 该类型实例允许/要求携带的数据结构 */
  readonly schemaRef?: SchemaRef;

  /** 类型定义本身的版本 */
  readonly version: string;

  /** 生命周期状态，仅用于类型治理 */
  readonly status: Status;
}
```

## Registration Pipeline

基于 Atomic Core，进一步设计出 Registration Pipeline，用于生成、注册、验证和产生 Agent 编排中的原子化节点和关系。整个过程分为四步：

- 创建规范定义：Definition Builder
- 公共字段校验：Validator
- 输出不可变定义：Register
- 创建实例：Instance Factory

### 创建规范定义：Definition Builder

关键代码设计如下：

```typescript
type QuestionnaireInputKind =
  | "text"
  | "long-text"
  | "single-select"
  | "reference"
  | "reference-list";

/** 两种 Definition 共用字段的问卷元数据。 */
type CommonDefinitionShape = Pick<
  SemanticTypeDefinition,
  "label" | "description" | "version" | "status"
>;

/** 某个 Definition 字段对应的问卷元数据。 */
interface QuestionnaireField<T, K extends DefinitionKey<T>> {
  /** 面向填写者的问题名称。 */
  readonly label: string;

  /** 说明该问题需要填写什么。 */
  readonly description: string;

  /** 必填性必须与原 Definition 保持一致。 */
  readonly required: K extends RequiredDefinitionKey<T> ? true : false;

  /** UI 或 CLI 使用的输入方式。 */
  readonly inputKind: QuestionnaireInputKind;

  /** 固定选择项必须符合原字段类型。 */
  readonly options?: readonly Extract<NonNullable<T[K]>, string>[];
}


/** Definition 的每个字段必须且只能配置一次。 */
type QuestionnaireFields<T> = {
  readonly [K in DefinitionKey<T>]-?: QuestionnaireField<T, K>;
};

/** 一套绑定到现有 Definition 的完整问卷。 */
interface QuestionnaireDefinition<T> {
  /** 问卷自身的稳定标识。 */
  readonly questionnaireId: string;

  /** 问卷的人类可读名称。 */
  readonly title: string;

  /** 问卷用途说明。 */
  readonly description: string;

  /** 与原 Definition 字段一一对应的问题。 */
  readonly fields: QuestionnaireFields<T>;
}

/** SemanticRelationTypeDefinition 的标准问卷。 */
const SEMANTIC_RELATION_TYPE_QUESTIONNAIRE = {
  questionnaireId: "cantilune.questionnaire.semantic-relation-type",
  title: "Semantic Relation Type Definition",
  description: "创建 Atomic Core 关系的具体语义类型。",
  fields: {
    relationTypeId: {
      label: "Relation Type ID",
      description: "填写全局稳定、带命名空间的关系类型标识。",
      required: true,
      inputKind: "text",
    },
    coreRelationKind: {
      label: "Core Relation Kind",
      description: "选择当前关系类型所属的 Atomic Core 关系。",
      required: true,
      inputKind: "single-select",
      options: [
        "participatesIn",
        "informs",
        "onBehalfOf",
        "attributedTo",
        "generates",
        "uses",
        "derivedFrom",
      ],
    },
    ...COMMON_DEFINITION_FIELDS,
    parentRelationTypeIds: {
      label: "Parent Relation Type IDs",
      description: "选择更一般的父关系类型；根关系类型可不填写。",
      required: false,
      inputKind: "reference-list",
    },
    sourceTypeIds: {
      label: "Source Type IDs",
      description: "选择允许作为关系起点的 Semantic Type。",
      required: false,
      inputKind: "reference-list",
    },
    targetTypeIds: {
      label: "Target Type IDs",
      description: "选择允许作为关系终点的 Semantic Type。",
      required: false,
      inputKind: "reference-list",
    },
    qualifierSchemaRef: {
      label: "Qualifier Schema",
      description: "选择用于验证 RelationInstance.qualifiers 的 Schema。",
      required: false,
      inputKind: "reference",
    },
  },
} as const satisfies QuestionnaireDefinition<SemanticRelationTypeDefinition>;

/** Builder 的创建结果。 */
type DefinitionBuildResult<T> =
  | { readonly ok: true; readonly definition: T }
  | { readonly ok: false; readonly missingFields: readonly DefinitionKey<T>[] };

/** Definition Builder 的公共能力。 */
interface DefinitionBuilder {
  /** 返回对象语义类型问卷。 */
  getSemanticTypeQuestionnaire(): QuestionnaireDefinition<SemanticTypeDefinition>;

  /** 返回关系语义类型问卷。 */
  getSemanticRelationTypeQuestionnaire(): QuestionnaireDefinition<SemanticRelationTypeDefinition>;

  /** 根据未完成答案创建对象语义类型候选定义。 */
  buildSemanticTypeDefinition(
    answers: Partial<SemanticTypeDefinition>,
  ): DefinitionBuildResult<SemanticTypeDefinition>;

  /** 根据未完成答案创建关系语义类型候选定义。 */
  buildSemanticRelationTypeDefinition(
    answers: Partial<SemanticRelationTypeDefinition>,
  ): DefinitionBuildResult<SemanticRelationTypeDefinition>;
}

/** 检查必填答案，并直接生成原 Definition 类型。 */
function buildFromQuestionnaire<T extends object>(
  questionnaire: QuestionnaireDefinition<T>,
  answers: Partial<T>,
): DefinitionBuildResult<T> {
  const keys = Object.keys(questionnaire.fields) as DefinitionKey<T>[];
  const missingFields = keys.filter(
    (key) => questionnaire.fields[key].required && answers[key] === undefined,
  );

  if (missingFields.length > 0) return { ok: false, missingFields };

  /** 这里只组装候选定义；字段合法性由 Validator 负责。 */
  return { ok: true, definition: { ...answers } as T };
}

/** 创建无状态 Definition Builder。 */
function createDefinitionBuilder(): DefinitionBuilder {
  return {
    getSemanticTypeQuestionnaire: () => SEMANTIC_TYPE_QUESTIONNAIRE,
    getSemanticRelationTypeQuestionnaire: () => SEMANTIC_RELATION_TYPE_QUESTIONNAIRE,

    buildSemanticTypeDefinition: (answers) =>
      buildFromQuestionnaire(SEMANTIC_TYPE_QUESTIONNAIRE, answers),

    buildSemanticRelationTypeDefinition: (answers) =>
      buildFromQuestionnaire(SEMANTIC_RELATION_TYPE_QUESTIONNAIRE, answers),
  };
}

/** SemanticTypeDefinition 的标准问卷。 */
const SEMANTIC_TYPE_QUESTIONNAIRE = {
  questionnaireId: "cantilune.questionnaire.semantic-type",
  title: "Semantic Type Definition",
  description: "创建 Principal、Activity 或 Entity 的具体语义类型。",
  fields: {
    typeId: {
      label: "Type ID",
      description: "填写全局稳定、带命名空间的语义类型标识。",
      required: true,
      inputKind: "text",
    },
    coreKind: {
      label: "Core Kind",
      description: "选择当前语义类型所属的 Atomic Core 对象类别。",
      required: true,
      inputKind: "single-select",
      options: ["principal", "activity", "entity"],
    },
    ...COMMON_DEFINITION_FIELDS,
    parentTypeIds: {
      label: "Parent Type IDs",
      description: "选择更一般的父语义类型；根类型可不填写。",
      required: false,
      inputKind: "reference-list",
    },
    schemaRef: {
      label: "Attribute Schema",
      description: "选择用于验证 AtomInstance.attributes 的 Schema。",
      required: false,
      inputKind: "reference",
    },
  },
} as const satisfies QuestionnaireDefinition<SemanticTypeDefinition>;

const COMMON_DEFINITION_FIELDS = {
  label: {
    label: "Label",
    description: "填写当前定义的人类可读名称。",
    required: true,
    inputKind: "text",
  },
  description: {
    label: "Description",
    description: "严格说明当前定义的语义及其适用边界。",
    required: true,
    inputKind: "long-text",
  },
  version: {
    label: "Version",
    description: "填写当前定义的治理版本。",
    required: true,
    inputKind: "text",
  },
  status: {
    label: "Status",
    description: "选择当前定义的治理状态。",
    required: true,
    inputKind: "single-select",
    options: ["experimental", "stable", "deprecated"],
  },
} as const satisfies QuestionnaireFields<CommonDefinitionShape>;
```

### 公共字段校验：Validator

关键代码设计如下：

```typescript
/** 单个校验问题。 */
interface ValidationIssue {
  /** 机器可识别的问题代码。 */
  readonly code: string;

  /** 问题对应的字段路径。 */
  readonly path?: string;

  /** 面向开发者的问题说明。 */
  readonly message: string;
}

/** Validator 的统一返回结果。 */
type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Validator 查询现有语义定义所需的只读能力。 */
interface SemanticDefinitionReader {
  /** 查询对象语义类型定义。 */
  getSemanticTypeDefinition(
    typeId: SemanticTypeId,
  ): SemanticTypeDefinition | undefined;

  /** 查询关系语义类型定义。 */
  getSemanticRelationTypeDefinition(
    relationTypeId: string,
  ): SemanticRelationTypeDefinition | undefined;
}

/** Validator 查询已有实例所需的只读能力。 */
interface InstanceReader {
  /** 查询 AtomInstance。 */
  getAtomInstance(instanceId: string): AtomInstance | undefined;

  /** 判断 AtomInstance 标识是否已存在。 */
  hasAtomInstance(instanceId: string): boolean;

  /** 判断 RelationInstance 标识是否已存在。 */
  hasRelationInstance(relationId: string): boolean;
}

/** Validator 解析并校验 Schema 所需的能力。 */
interface SchemaValidator {
  /** 判断 Schema 是否存在且可用。 */
  hasSchema(schemaRef: SchemaRef): boolean;

  /** 使用 Schema 校验 attributes 或 qualifiers。 */
  validate(
    schemaRef: SchemaRef,
    value: Readonly<Record<string, unknown>> | undefined,
  ): ValidationResult;
}

/** Definition 和 Instance 的统一校验组件。 */
interface Validator {
  /** 校验对象语义类型定义。 */
  validateSemanticTypeDefinition(
    definition: SemanticTypeDefinition,
    definitions: SemanticDefinitionReader,
  ): ValidationResult;

  /** 校验关系语义类型定义。 */
  validateSemanticRelationTypeDefinition(
    definition: SemanticRelationTypeDefinition,
    definitions: SemanticDefinitionReader,
  ): ValidationResult;

  /** 校验 AtomInstance。 */
  validateAtomInstance(
    instance: AtomInstance,
    definitions: SemanticDefinitionReader,
    instances: InstanceReader,
  ): ValidationResult;

  /** 校验 RelationInstance。 */
  validateRelationInstance(
    instance: RelationInstance,
    definitions: SemanticDefinitionReader,
    instances: InstanceReader,
  ): ValidationResult;
}

/** 创建无状态 Validator。 */
function createValidator(
  schemaValidator: SchemaValidator,
): Validator {
  // 四个校验函数将在后续逐个实现。
  throw new Error("Not implemented");
}
```

### 输出不可变定义：Register

关键代码设计如下：

```typescript
/** Definition 注册结果。 */
type RegistrationResult<T> =
  | { readonly ok: true; readonly definition: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Semantic Definition 的权威注册表。 */
interface SemanticRegistry extends SemanticDefinitionReader {
  /** 校验并注册对象语义类型。 */
  registerSemanticTypeDefinition(
    definition: SemanticTypeDefinition,
  ): RegistrationResult<SemanticTypeDefinition>;

  /** 校验并注册关系语义类型。 */
  registerSemanticRelationTypeDefinition(
    definition: SemanticRelationTypeDefinition,
  ): RegistrationResult<SemanticRelationTypeDefinition>;

  /** 返回全部对象语义类型。 */
  listSemanticTypeDefinitions(): readonly SemanticTypeDefinition[];

  /** 返回全部关系语义类型。 */
  listSemanticRelationTypeDefinitions(): readonly SemanticRelationTypeDefinition[];
}

/** 隔离 Registry 与调用者持有的数据引用。 */
function clone<T>(value: T): T {
  return structuredClone(value);
}

/** 校验并写入某一种 Definition。 */
function registerDefinition<Id, T>(
  id: Id,
  definition: T,
  definitions: Map<Id, T>,
  validation: ValidationResult,
): RegistrationResult<T> {
  if (!validation.ok) return validation;

  const stored = clone(definition);
  definitions.set(id, stored);

  return { ok: true, definition: clone(stored) };
}

/** 创建 Semantic Registry。 */
function createSemanticRegistry(validator: Validator): SemanticRegistry {
  const typeDefinitions = new Map<SemanticTypeId, SemanticTypeDefinition>();
  const relationDefinitions = new Map<string, SemanticRelationTypeDefinition>();

  /** Validator 使用的只读查询能力。 */
  const reader: SemanticDefinitionReader = {
    getSemanticTypeDefinition(typeId) {
      const definition = typeDefinitions.get(typeId);
      return definition === undefined ? undefined : clone(definition);
    },

    getSemanticRelationTypeDefinition(relationTypeId) {
      const definition = relationDefinitions.get(relationTypeId);
      return definition === undefined ? undefined : clone(definition);
    },
  };

  return {
    ...reader,

    registerSemanticTypeDefinition(definition) {
      const validation = validator.validateSemanticTypeDefinition(definition, reader);

      return registerDefinition(
        definition.typeId,
        definition,
        typeDefinitions,
        validation,
      );
    },

    registerSemanticRelationTypeDefinition(definition) {
      const validation = validator.validateSemanticRelationTypeDefinition(
        definition,
        reader,
      );

      return registerDefinition(
        definition.relationTypeId,
        definition,
        relationDefinitions,
        validation,
      );
    },

    listSemanticTypeDefinitions() {
      return [...typeDefinitions.values()]
        .sort((left, right) => left.typeId.localeCompare(right.typeId))
        .map(clone);
    },

    listSemanticRelationTypeDefinitions() {
      return [...relationDefinitions.values()]
        .sort((left, right) => left.relationTypeId.localeCompare(right.relationTypeId))
        .map(clone);
    },
  };
}
```

### 创建实例：Instance Factory

关键代码设计如下：

```typescript
/** 
* 假设 Registry 中使用的深拷贝函数已经抽成公共工具
* 创建深层副本，隔离内部存储与外部调用者的引用。 
*/
export function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

/** Instance Factory 的创建结果。 */
type InstanceCreationResult<T> =
  | { readonly ok: true; readonly instance: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/** Instance Factory 的公共能力。 */
interface InstanceFactory extends InstanceReader {
  /** 查询 RelationInstance。 */
  getRelationInstance(relationId: string): RelationInstance | undefined;

  /** 校验、创建并保存 AtomInstance。 */
  createAtomInstance(instance: AtomInstance): InstanceCreationResult<AtomInstance>;

  /** 校验、创建并保存 RelationInstance。 */
  createRelationInstance(instance: RelationInstance): InstanceCreationResult<RelationInstance>;

  /** 返回全部 AtomInstance。 */
  listAtomInstances(): readonly AtomInstance[];

  /** 返回全部 RelationInstance。 */
  listRelationInstances(): readonly RelationInstance[];
}

/** 校验通过后，将实例写入指定 Map。 */
function storeInstance<T>(
  id: string,
  instance: T,
  instances: Map<string, T>,
  validation: ValidationResult,
): InstanceCreationResult<T> {
  if (!validation.ok) return validation;

  const stored = cloneValue(instance);
  instances.set(id, stored);

  return { ok: true, instance: cloneValue(stored) };
}

/** 创建 Instance Factory。 */
function createInstanceFactory(
  definitions: SemanticDefinitionReader,
  validator: Validator,
): InstanceFactory {
  const atomInstances = new Map<string, AtomInstance>();
  const relationInstances = new Map<string, RelationInstance>();

  /** Validator 使用的实例只读查询能力。 */
  const reader: InstanceReader = {
    getAtomInstance(instanceId) {
      const instance = atomInstances.get(instanceId);
      return instance === undefined ? undefined : cloneValue(instance);
    },

    hasAtomInstance(instanceId) {
      return atomInstances.has(instanceId);
    },

    hasRelationInstance(relationId) {
      return relationInstances.has(relationId);
    },
  };

  return {
    ...reader,

    getRelationInstance(relationId) {
      const instance = relationInstances.get(relationId);
      return instance === undefined ? undefined : cloneValue(instance);
    },

    createAtomInstance(instance) {
      const validation = validator.validateAtomInstance(instance, definitions, reader);
      return storeInstance(instance.instanceId, instance, atomInstances, validation);
    },

    createRelationInstance(instance) {
      const validation = validator.validateRelationInstance(instance, definitions, reader);
      return storeInstance(instance.relationId, instance, relationInstances, validation);
    },

    listAtomInstances() {
      return [...atomInstances.values()]
        .sort((left, right) => left.instanceId.localeCompare(right.instanceId))
        .map(cloneValue);
    },

    listRelationInstances() {
      return [...relationInstances.values()]
        .sort((left, right) => left.relationId.localeCompare(right.relationId))
        .map(cloneValue);
    },
  };
}
```

## Runtime Pipeline

Runtime Pipeline 分为三个部分：

- Semantic Coprocessor Model：语义协处理器，是一个极小的模型，用于专门的Runtime Pipeline。
- Static Definition and Instance Pool：静态定义和实例池，用于规范存储由 Registration Pipeline 产生的结果。
- Runtime：Agent 真正的运行时。

该过程完整的 Pipeline 是：

- 当 Static Definition and Instance Pool 为空时，Semantic Coprocessor Model 基于 Registration Pipeline 开始创建、验证、注册和实例化。
- 当 Static Definition and Instance Pool 已经不为空时，此时已经形成了 Agent 的雏形，在 Agent 工作过程中会形成 Runtime，Semantic Coprocessor Model 负责关注 Runtime 中是否出现新东西、基于已有的 Static Definition and Instance Pool 继续持续补充，如此循环。

## Packages With Schema

这部分为整个 Agent Orchestration and Observation 视作活水，从 LLM Protocal Setup 到各种各样的 MCP 到各种各样的 Skills 到各种各样的 Plugin 都在此范围内，从而实现了完整可插拔和完整可装载。

## Appendix

### 模型卡片

Qwen2.5 is the latest series of Qwen large language models. For Qwen2.5, we release a number of base language models and instruction-tuned language models ranging from 0.5 to 72 billion parameters. Qwen2.5 brings the following improvements upon Qwen2:

Significantly more knowledge and has greatly improved capabilities in coding and mathematics, thanks to our specialized expert models in these domains.
Significant improvements in instruction following, generating long texts (over 8K tokens), understanding structured data (e.g, tables), and generating structured outputs especially JSON. More resilient to the diversity of system prompts, enhancing role-play implementation and condition-setting for chatbots.
Long-context Support up to 128K tokens and can generate up to 8K tokens.
Multilingual support for over 29 languages, including Chinese, English, French, Spanish, Portuguese, German, Italian, Russian, Japanese, Korean, Vietnamese, Thai, Arabic, and more.
This repo contains the base 0.5B Qwen2.5 model, which has the following features:

Type: Causal Language Models
Training Stage: Pretraining
Architecture: transformers with RoPE, SwiGLU, RMSNorm, Attention QKV bias and tied word embeddings
Number of Parameters: 0.49B
Number of Paramaters (Non-Embedding): 0.36B
Number of Layers: 24
Number of Attention Heads (GQA): 14 for Q and 2 for KV
Context Length: Full 32,768 tokens
We do not recommend using base language models for conversations. Instead, you can apply post-training, e.g., SFT, RLHF, continued pretraining, etc., on this model.

For more details, please refer to our blog, GitHub, and Documentation.

Requirements
The code of Qwen2.5 has been in the latest Hugging face transformers and we advise you to use the latest version of transformers.

With transformers<4.37.0, you will encounter the following error:

KeyError: 'qwen2'

Evaluation & Performance
Detailed evaluation results are reported in this 📑 blog.

For requirements on GPU memory and the respective throughput, see results here.

Citation
If you find our work helpful, feel free to give us a cite.

@misc{qwen2.5,
    title = {Qwen2.5: A Party of Foundation Models},
    url = {https://qwenlm.github.io/blog/qwen2.5/},
    author = {Qwen Team},
    month = {September},
    year = {2024}
}

@article{qwen2,
      title={Qwen2 Technical Report}, 
      author={An Yang and Baosong Yang and Binyuan Hui and Bo Zheng and Bowen Yu and Chang Zhou and Chengpeng Li and Chengyuan Li and Dayiheng Liu and Fei Huang and Guanting Dong and Haoran Wei and Huan Lin and Jialong Tang and Jialin Wang and Jian Yang and Jianhong Tu and Jianwei Zhang and Jianxin Ma and Jin Xu and Jingren Zhou and Jinze Bai and Jinzheng He and Junyang Lin and Kai Dang and Keming Lu and Keqin Chen and Kexin Yang and Mei Li and Mingfeng Xue and Na Ni and Pei Zhang and Peng Wang and Ru Peng and Rui Men and Ruize Gao and Runji Lin and Shijie Wang and Shuai Bai and Sinan Tan and Tianhang Zhu and Tianhao Li and Tianyu Liu and Wenbin Ge and Xiaodong Deng and Xiaohuan Zhou and Xingzhang Ren and Xinyu Zhang and Xipin Wei and Xuancheng Ren and Yang Fan and Yang Yao and Yichang Zhang and Yu Wan and Yunfei Chu and Yuqiong Liu and Zeyu Cui and Zhenru Zhang and Zhihao Fan},
      journal={arXiv preprint arXiv:2407.10671},
      year={2024}
}

### 代码要求

请将源代码放在 D:\moonweave-ai\cantilune-prelude\src，语言尽可能使用typescript，允许使用少量python用于 qwen-2.5-0.5b 的部署，请保证代码足够的模块化(一个文件不要有太多行代码)、层次化(不要只构建一级或者二级目录，而是按需求层次化构建多层目录保证文件结构清晰)，禁止任何mock、smoke和非真实可用的模拟行为，禁止任何冗余代码、硬编码，禁止大量使用if-else/which/case类构建硬逻辑，请保证代码在完全基于上述关键代码片段进行扩展的同时尽可能保持精炼简短。

### 模型部署

请你完整部署模型，这样才能实现真实测试。

### 前端设计

前端设计请参考 D:\moonweave-ai\cantilune-prelude\reference\website中的代码，所有的风格、字体、设计等等全部不变，变的只是功能组件。