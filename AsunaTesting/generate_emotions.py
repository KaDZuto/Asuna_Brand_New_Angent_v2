import os
import json

MODELS = ['asuna_01', 'asuna_02', 'asuna_03']
RES_BASE = 'resources/models'

EMOTIONS = {
    # --- Радостные и Положительные (Расширенный список) ---
    'F_EUPHORIA': {'eye_open': 1.2, 'eye_smile': 1.0, 'brow_y': -0.5, 'brow_x': 0, 'brow_angle': 0.5, 'mouth_form': 1.5, 'cheek': 1.5, 'tear': 0},
    'F_PLAYFUL': {'eye_open': 0.8, 'eye_smile': 0.5, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': 0.8, 'cheek': 0.5, 'tear': 0},
    'F_WARM_SMILE': {'eye_open': 0.7, 'eye_smile': 0.8, 'brow_y': -0.2, 'brow_x': 0, 'brow_angle': 0.2, 'mouth_form': 0.6, 'cheek': 1.0, 'tear': 0},
    'F_GIGGLE': {'eye_open': 0.4, 'eye_smile': 1.0, 'brow_y': -0.4, 'brow_x': 0, 'brow_angle': 0.4, 'mouth_form': 1.2, 'cheek': 1.5, 'tear': 0},
    'F_TENDER': {'eye_open': 0.9, 'eye_smile': 0.6, 'brow_y': -0.2, 'brow_x': 0, 'brow_angle': 0.2, 'mouth_form': 0.4, 'cheek': 0.8, 'tear': 0},
    'F_SNEAKY': {'eye_open': 0.6, 'eye_smile': 0, 'brow_y': 0, 'brow_x': -0.4, 'brow_angle': -0.3, 'mouth_form': 0.3, 'cheek': 0, 'tear': 0},
    'F_SMUG': {'eye_open': 0.7, 'eye_smile': 0.2, 'brow_y': 0.2, 'brow_x': 0, 'brow_angle': -0.3, 'mouth_form': 0.5, 'cheek': 0, 'tear': 0},
    'F_TEASING': {'eye_open': 0.8, 'eye_smile': 0.4, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': 0.6, 'mouth_form': 0.7, 'cheek': 0.4, 'tear': 0},
    'F_PROUD': {'eye_open': 1.0, 'eye_smile': 0.2, 'brow_y': -0.1, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': 0.3, 'cheek': 0, 'tear': 0},
    'F_ADORE': {'eye_open': 1.3, 'eye_smile': 0.7, 'brow_y': -0.4, 'brow_x': 0, 'brow_angle': 0.4, 'mouth_form': 0.5, 'cheek': 1.8, 'tear': 0},
    'F_RADIANT': {'eye_open': 1.2, 'eye_smile': 0.8, 'brow_y': -0.5, 'brow_x': 0, 'brow_angle': 0.5, 'mouth_form': 1.5, 'cheek': 1.8, 'tear': 0},
    'F_CHUCKLE': {'eye_open': 0.5, 'eye_smile': 1.0, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': 1.2, 'cheek': 1.2, 'tear': 0},
    'F_BEAMING': {'eye_open': 1.0, 'eye_smile': 0.6, 'brow_y': -0.4, 'brow_x': 0, 'brow_angle': 0.4, 'mouth_form': 1.4, 'cheek': 1.2, 'tear': 0},
    'F_DELIGHTED': {'eye_open': 1.4, 'eye_smile': 0.6, 'brow_y': -0.6, 'brow_x': 0, 'brow_angle': 0.5, 'mouth_form': 1.3, 'cheek': 1.0, 'tear': 0},
    'F_SQUEAL': {'eye_open': 1.5, 'eye_smile': 0.5, 'brow_y': -0.7, 'brow_x': 0, 'brow_angle': 0.6, 'mouth_form': 1.1, 'cheek': 2.0, 'tear': 0},
    'F_SMILE_SHY': {'eye_open': 0.7, 'eye_smile': 0.8, 'brow_y': 0.1, 'brow_x': 0, 'brow_angle': 0.2, 'mouth_form': 0.6, 'cheek': 1.8, 'tear': 0},
    'F_CHEERFUL': {'eye_open': 1.1, 'eye_smile': 0.5, 'brow_y': -0.4, 'brow_x': 0, 'brow_angle': 0.4, 'mouth_form': 1.2, 'cheek': 0.8, 'tear': 0},
    'F_SMILE_CUTE': {'eye_open': 0.8, 'eye_smile': 0.9, 'brow_y': -0.2, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': 0.8, 'cheek': 1.5, 'tear': 0},
    'F_BLISS': {'eye_open': 0.2, 'eye_smile': 0.8, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': 0.5, 'cheek': 1.0, 'tear': 0},
    'F_HAPPINESS': {'eye_open': 1.0, 'eye_smile': 0.7, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': 1.0, 'cheek': 0.8, 'tear': 0},

    # --- Грустные и Меланхоличные ---
    'F_HEARTBROKEN': {'eye_open': 0.6, 'eye_smile': 0, 'brow_y': 0.4, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': -0.7, 'cheek': 0, 'tear': 1.0},
    'F_MELANCHOLY': {'eye_open': 0.7, 'eye_smile': 0, 'brow_y': 0.3, 'brow_x': 0, 'brow_angle': 0.2, 'mouth_form': -0.4, 'cheek': 0.5, 'tear': 0},
    'F_DEPRESSED': {'eye_open': 0.5, 'eye_smile': 0, 'brow_y': 0.5, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.6, 'cheek': 0, 'tear': 0},
    'F_DISAPPOINTED': {'eye_open': 0.7, 'eye_smile': 0, 'brow_y': 0.2, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.3, 'cheek': 0, 'tear': 0},
    'F_LONGING': {'eye_open': 0.8, 'eye_smile': 0, 'brow_y': -0.2, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': -0.2, 'cheek': 0.6, 'tear': 0},
    'F_SAD_CUTE': {'eye_open': 0.9, 'eye_smile': 0, 'brow_y': 0.3, 'brow_x': 0, 'brow_angle': 0.4, 'mouth_form': -0.8, 'cheek': 1.2, 'tear': 0},

    # --- Раздражение и Гнев ---
    'F_IRRITATED': {'eye_open': 0.6, 'eye_smile': 0, 'brow_y': -0.6, 'brow_x': -0.4, 'brow_angle': -0.6, 'mouth_form': -0.2, 'cheek': 0, 'tear': 0},
    'F_FURIOUS': {'eye_open': 0.4, 'eye_smile': 0, 'brow_y': -0.9, 'brow_x': -0.8, 'brow_angle': -1.0, 'mouth_form': -1.0, 'cheek': 0, 'tear': 0},
    'F_POUTY': {'eye_open': 1.0, 'eye_smile': 0, 'brow_y': 0.1, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.7, 'cheek': 0.5, 'tear': 0},
    'F_SKEPTICAL': {'eye_open': 0.7, 'eye_smile': 0, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': -0.5, 'mouth_form': 0, 'cheek': 0, 'tear': 0},
    'F_DISGUSTED': {'eye_open': 0.5, 'eye_smile': 0, 'brow_y': -0.5, 'brow_x': 0, 'brow_angle': -0.8, 'mouth_form': -0.8, 'cheek': 0, 'tear': 0},

    # --- Удивление и Смятение ---
    'F_SHOCKED': {'eye_open': 1.5, 'eye_smile': 0, 'brow_y': -1.0, 'brow_x': 0.4, 'brow_angle': 0, 'mouth_form': -1.0, 'cheek': 0, 'tear': 0},
    'F_CONFUSED': {'eye_open': 0.9, 'eye_smile': 0, 'brow_y': -0.4, 'brow_x': 0.3, 'brow_angle': -0.3, 'mouth_form': -0.2, 'cheek': 0, 'tear': 0},
    'F_CURIOUS': {'eye_open': 1.1, 'eye_smile': 0, 'brow_y': -0.3, 'brow_x': 0.2, 'brow_angle': 0.2, 'mouth_form': 0.2, 'cheek': 0, 'tear': 0},
    'F_AWKWARD': {'eye_open': 0.7, 'eye_smile': 0.2, 'brow_y': 0, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': 0.1, 'cheek': 1.5, 'tear': 0},
    'F_EMBARRASSED': {'eye_open': 0.4, 'eye_smile': 0.5, 'brow_y': 0.2, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': 0, 'cheek': 2.0, 'tear': 0},
    'F_SHY': {'eye_open': 0.6, 'eye_smile': 0.3, 'brow_y': 0.3, 'brow_x': 0, 'brow_angle': 0.2, 'mouth_form': 0, 'cheek': 1.2, 'tear': 0},

    # --- Состояния ---
    'F_BORED': {'eye_open': 0.6, 'eye_smile': 0, 'brow_y': 0.1, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.1, 'cheek': 0, 'tear': 0},
    'F_SIGH': {'eye_open': 0.3, 'eye_smile': 0, 'brow_y': 0, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.4, 'cheek': 0, 'tear': 0},
    'F_SLEEPY': {'eye_open': 0.5, 'eye_smile': 0, 'brow_y': 0.2, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.2, 'cheek': 0, 'tear': 0},
    'F_EXHAUSTED': {'eye_open': 0.4, 'eye_smile': 0, 'brow_y': 0.4, 'brow_x': 0, 'brow_angle': 0, 'mouth_form': -0.3, 'cheek': 0, 'tear': 0},
    'F_DREAMY': {'eye_open': 0.6, 'eye_smile': 0.6, 'brow_y': -0.3, 'brow_x': 0, 'brow_angle': 0.3, 'mouth_form': 0.4, 'cheek': 0.8, 'tear': 0},
}

def create_expression_file(model_id, emo_name, params):
    exp_dir = os.path.join(RES_BASE, model_id, 'exp')
    os.makedirs(exp_dir, exist_ok=True)

    expression_data = {
        "type": "Live2D Expression",
        "fade_in": 500,
        "fade_out": 500,
        "params": [
            {"id": "PARAM_EYE_L_OPEN", "val": params['eye_open']},
            {"id": "PARAM_EYE_R_OPEN", "val": params['eye_open']},
            {"id": "PARAM_EYE_L_SMILE", "val": params['eye_smile']},
            {"id": "PARAM_EYE_R_SMILE", "val": params['eye_smile']},
            {"id": "PARAM_BROW_L_Y", "val": params['brow_y']},
            {"id": "PARAM_BROW_R_Y", "val": params['brow_y']},
            {"id": "PARAM_BROW_L_X", "val": params['brow_x']},
            {"id": "PARAM_BROW_R_X", "val": params['brow_x']},
            {"id": "PARAM_BROW_L_ANGLE", "val": params['brow_angle']},
            {"id": "PARAM_BROW_R_ANGLE", "val": params['brow_angle']},
            {"id": "PARAM_MOUTH_FORM", "val": params['mouth_form']},
            {"id": "PARAM_CHEEK_01", "val": params['cheek']},
            {"id": "PARAM_CHEEK_02", "val": params['cheek']},
            {"id": "PARAM_TEAR", "val": params['tear']},
        ]
    }

    with open(os.path.join(exp_dir, f"{emo_name}.exp.json"), 'w', encoding='utf-8') as f:
        json.dump(expression_data, f, indent=2)

def update_manifest(model_id):
    manifest_path = os.path.join(RES_BASE, model_id, f"{model_id}.model.json")
    if not os.path.exists(manifest_path):
        return

    with open(manifest_path, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    if 'expressions' not in manifest:
        manifest['expressions'] = []

    existing_names = {e['name'] for e in manifest['expressions']}

    for emo_name in EMOTIONS:
        if emo_name not in existing_names:
            manifest['expressions'].append({
                "name": emo_name,
                "file": f"exp/{emo_name}.exp.json"
            })

    with open(manifest_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)

for mid in MODELS:
    for name, params in EMOTIONS.items():
        create_expression_file(mid, name, params)
    update_manifest(mid)

print("Success: Created new joyful and diverse emotions for all models.")
