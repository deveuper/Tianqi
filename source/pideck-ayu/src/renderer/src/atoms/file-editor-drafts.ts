import { atom } from "jotai";
import { FileEditorDrafts } from "../utils/fileEditorDrafts";

export const fileEditorDraftsAtom = atom(() => new FileEditorDrafts());
