-- P15a (UI-52): a validation's curves, confusion matrix and wrong images, kept with its score.
-- JSON of the worker's size_ap, ms_per_image, params, curves, confusion, wrong_images and
-- wrong_images_total, with each wrong image's path swapped for its image ID. NULL: an older score.
ALTER TABLE val_scores ADD COLUMN detail TEXT;
