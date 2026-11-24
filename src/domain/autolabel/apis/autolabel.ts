import type {
  Groups,
  ModelRef,
  NewAutolabel,
  Scope,
  Started,
} from "@/domain/autolabel/apis/autolabel.dto";
import call from "@/shared/api";

export async function getAutolabelGroups(
  datasetId: string,
  scope: Scope,
  imageIds: string[],
) {
  return call<Groups>("get_autolabel_groups", { datasetId, scope, imageIds });
}

export async function getModelClasses(weights: ModelRef) {
  return call<string[]>("get_model_classes", { weights });
}

export async function startAutolabel(n: NewAutolabel) {
  return call<Started>("start_autolabel", { new: n });
}
